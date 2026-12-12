import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatPanel } from './ChatPanel'

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'token-123' } } }) },
  },
}))

const fetchMock = vi.fn<typeof fetch>()
let status: object
let chat: (init: RequestInit) => Response

/** A response whose body arrives in separate chunks, split mid-line like a real network. */
function streamOf(...chunks: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
}

function line(event: object): string {
  return JSON.stringify(event) + '\n'
}

function renderPanel() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ChatPanel userId="user-1" />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

async function openPanel() {
  const user = renderPanel()
  await user.click(await screen.findByRole('button', { name: 'Ask AI' }))
  return user
}

function chatBodies(): { message: string; history: unknown[] }[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith('/ai/chat'))
    .map(([, init]) => JSON.parse(String(init?.body)))
}

beforeEach(() => {
  status = { enabled: true, ready: true, model: 'qwen3:1.7b' }
  chat = () =>
    streamOf(
      line({ type: 'scope', text: 'March 2026 · Food' }),
      '{"type":"token","text":"You spent "}\n{"type":"tok',
      'en","text":"₹1,250.00."}\n',
      line({ type: 'done' }),
    )
  fetchMock.mockReset().mockImplementation(async (input, init) => {
    if (String(input).endsWith('/ai/status')) return Response.json(status)
    return chat(init ?? {})
  })
  vi.stubGlobal('fetch', fetchMock)
  Element.prototype.scrollTo = () => {}
})

describe('ChatPanel', () => {
  it('shows nothing when AI is turned off', async () => {
    status = { enabled: false, ready: false, model: null }
    renderPanel()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument()
  })

  it('shows nothing when the status check fails', async () => {
    fetchMock.mockImplementation(async () => Response.json({}, { status: 500 }))
    renderPanel()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument()
  })

  it('streams an answer, with the login token and time zone', async () => {
    const user = await openPanel()
    await user.type(screen.getByRole('textbox', { name: 'Your question' }), 'Food this month?{Enter}')

    expect(await screen.findByText('You spent ₹1,250.00.')).toBeInTheDocument()
    expect(screen.getByText('Looked at: March 2026 · Food')).toBeInTheDocument()
    expect(screen.getByText('Food this month?')).toBeInTheDocument()

    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/ai/chat'))
    const headers = call?.[1]?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer token-123')
    expect(headers['X-Time-Zone']).toBeTruthy()
    expect(chatBodies()[0]).toEqual({ message: 'Food this month?', history: [] })
  })

  it('sends earlier turns with a follow-up question', async () => {
    const user = await openPanel()
    await user.click(screen.getByRole('button', { name: 'How much did I spend this month?' }))
    await screen.findByText('You spent ₹1,250.00.')
    await user.type(screen.getByRole('textbox'), 'And last month?{Enter}')

    await vi.waitFor(() => expect(chatBodies()).toHaveLength(2))
    expect(chatBodies()[1]).toEqual({
      message: 'And last month?',
      history: [
        { role: 'user', content: 'How much did I spend this month?' },
        { role: 'assistant', content: 'You spent ₹1,250.00.' },
      ],
    })
  })

  it('shows errors from the server and from the stream', async () => {
    chat = () => Response.json({ detail: 'AI features are turned off' }, { status: 503 })
    const user = await openPanel()
    await user.type(screen.getByRole('textbox'), 'Hi{Enter}')
    expect(await screen.findByText(/Check that Ollama is running/)).toBeInTheDocument()

    chat = () =>
      streamOf(
        line({ type: 'token', text: 'You ' }),
        line({ type: 'error', message: 'The AI model is not available.' }),
      )
    await user.type(screen.getByRole('textbox'), 'Hi again{Enter}')
    expect(await screen.findByText('The AI model is not available.')).toBeInTheDocument()

    // Failed answers are not sent back as history.
    chat = () => streamOf(line({ type: 'done' }))
    await user.type(screen.getByRole('textbox'), 'Third{Enter}')
    await vi.waitFor(() => expect(chatBodies()).toHaveLength(3))
    expect(chatBodies()[2]?.history).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'user', content: 'Hi again' },
    ])
  })

  it('stops an answer', async () => {
    chat = (init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(line({ type: 'token', text: 'Partial' })))
            init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
          },
        }),
      )
    const user = await openPanel()
    await user.type(screen.getByRole('textbox'), 'Long question{Enter}')
    await screen.findByText('Partial')
    await user.click(screen.getByRole('button', { name: 'Stop' }))

    expect(await screen.findByText('Stopped.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('warns when the model is not running', async () => {
    status = { enabled: true, ready: false, model: 'qwen3:1.7b' }
    await openPanel()
    expect(screen.getByRole('alert')).toHaveTextContent('The AI model isn’t running')
  })

  it('closes with Escape and returns focus to the button', async () => {
    const user = await openPanel()
    expect(screen.getByRole('dialog', { name: 'Ask about your spending' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask AI' })).toHaveFocus()
  })
})
