import { BASE_URL, type Category, authHeaders } from './api'
import { ApiError } from './api-error'
import type { PromptMessage } from './browserModel'

export interface AIStatus {
  enabled: boolean // the server has AI turned on
  ready: boolean // Ollama is running with the model downloaded
  model: string | null
  browser: boolean // the chatbot may run its model in the browser (WebGPU)
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

/** One line of the server's NDJSON stream. */
export type ChatEvent =
  | { type: 'scope'; text: string } // what the server looked at, e.g. "March 2026 · Food"
  | { type: 'token'; text: string } // the next piece of the answer
  | { type: 'error'; message: string }
  | { type: 'done' }

function messageFor(status: number): string {
  if (status === 401) return 'Your session has expired. Log out, then log in again.'
  if (status === 422) return 'That message can’t be sent. Keep it under 500 characters.'
  if (status === 503) return 'The AI assistant isn’t available. Check that Ollama is running.'
  return 'The server had a problem. Try again in a moment.'
}

async function send(path: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(BASE_URL + path, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  if (!response.ok) throw new ApiError(response.status, messageFor(response.status))
  return response
}

export async function getAIStatus(signal?: AbortSignal): Promise<AIStatus> {
  const response = await send('/ai/status', { headers: await authHeaders(), signal })
  return (await response.json()) as AIStatus
}

/**
 * Ask a question and receive the answer piece by piece.
 *
 * EventSource, the browser's usual streaming API, cannot send the login header, so this reads
 * the response body as a stream instead. The server sends NDJSON: one JSON object per line.
 * Network chunks do not line up with lines, so text is buffered until each newline.
 */
export async function streamChat(
  message: string,
  history: ChatTurn[],
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await send('/ai/chat', {
    method: 'POST',
    headers: {
      ...(await authHeaders()),
      'Content-Type': 'application/json',
      // So "this month" means the user's month, not the server's.
      'X-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: JSON.stringify({ message, history }),
    signal,
  })
  if (!response.body) throw new ApiError(0, 'The answer could not be read.')

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? '' // the last piece may be an unfinished line
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line) as ChatEvent
      onEvent(event)
      if (event.type === 'done' || event.type === 'error') return
    }
  }
  throw new ApiError(0, 'The answer was cut off. Try again.')
}

export interface CategorySuggestion {
  category: Category | null // null: no confident suggestion
  source: 'history' | 'ai' | null // the user's past expenses, or the AI model
}

/** Works even when AI is off: the server then suggests from the user's history only. */
export async function suggestCategory(
  description: string,
  signal?: AbortSignal,
): Promise<CategorySuggestion> {
  const response = await send('/ai/categorize', {
    method: 'POST',
    headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
    signal,
  })
  return (await response.json()) as CategorySuggestion
}

// Browser mode: the model runs on this device, and the server prepares the prompts. The server
// checks the login on every call and builds facts only from this user's own expenses.

export interface PreparedPlan {
  messages: PromptMessage[]
  schema: object
}

export interface PreparedAnswer {
  reply: string | null // a fixed reply, for questions that aren't about expenses
  scope: string | null
  messages: PromptMessage[] | null // the writer prompt, with this user's facts
}

async function postJSON<T>(path: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await send(path, {
    method: 'POST',
    headers: {
      ...(await authHeaders()),
      'Content-Type': 'application/json',
      'X-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: JSON.stringify(body),
    signal,
  })
  return (await response.json()) as T
}

export function preparePlan(message: string, history: ChatTurn[], signal?: AbortSignal) {
  return postJSON<PreparedPlan>('/ai/prepare-plan', { message, history }, signal)
}

export function prepareAnswer(
  message: string,
  history: ChatTurn[],
  plan: string,
  signal?: AbortSignal,
) {
  return postJSON<PreparedAnswer>('/ai/prepare-answer', { message, history, plan }, signal)
}
