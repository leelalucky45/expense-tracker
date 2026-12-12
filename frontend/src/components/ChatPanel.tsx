import { useQuery } from '@tanstack/react-query'
import type { WebWorkerMLCEngine } from '@mlc-ai/web-llm'
import { CircleAlert, Download, SendHorizontal, Sparkles, Square, X } from 'lucide-react'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { type ChatTurn, getAIStatus, prepareAnswer, preparePlan, streamChat } from '../lib/ai'
import { ApiError } from '../lib/api-error'
import {
  generatePlan,
  isModelDownloaded,
  type LoadProgress,
  loadModel,
  removeModel,
  streamAnswer,
} from '../lib/browserModel'
import { type BrowserModelId, detectBrowserModel, MODEL_DOWNLOAD_MB } from '../lib/webgpu'
import { Spinner } from './Feedback'

interface ChatMessage extends ChatTurn {
  scope?: string // what the server looked at, shown under an answer
  error?: string
  stopped?: boolean
}

const SUGGESTIONS = [
  'How much did I spend this month?',
  'What was my biggest expense last month?',
  'How much did I spend on food in the last 3 months?',
]
const MAX_LENGTH = 500
const MODEL_FAILED = 'The AI model stopped working. Reload the page and try again.'

/** Browser mode: the model's state on this device. */
type Setup =
  | { state: 'checking' } // looking for a downloaded copy
  | { state: 'download' } // not downloaded yet: waiting for the user's consent
  | { state: 'loading'; progress: LoadProgress }
  | { state: 'ready' }
  | { state: 'error'; message: string }

/** Earlier, finished turns to send with a question, so follow-ups like "and last month?" work. */
function historyOf(messages: ChatMessage[]): ChatTurn[] {
  return messages
    .filter((message) => message.content && !message.error && !message.stopped)
    .slice(-6)
    .map(({ role, content }) => ({ role, content: content.slice(0, 2000) }))
}

/**
 * The AI chat: a button at the bottom right that opens a side panel. History lives only in
 * this component's state: it is never stored, and is gone after a reload or logout.
 *
 * Two modes, chosen automatically:
 * - server: the backend runs the model (local development with Ollama).
 * - browser: the model runs on this device with WebGPU (the live site). The backend prepares
 *   the prompts and computes the facts from this user's expenses; nothing goes to an AI company.
 * With neither available, it renders nothing, so the app looks the same as before.
 */
export function ChatPanel({ userId }: { userId: string }) {
  const status = useQuery({
    queryKey: ['ai-status', userId],
    queryFn: ({ signal }) => getAIStatus(signal),
    staleTime: 60_000,
    retry: false,
  })
  // Only checked when the server has no model but allows the browser to run one.
  const device = useQuery({
    queryKey: ['webgpu'],
    queryFn: detectBrowserModel,
    enabled: status.data?.enabled === false && status.data.browser,
    staleTime: Infinity,
    retry: false,
  })
  const [setup, setSetup] = useState<Setup>({ state: 'checking' })
  const engine = useRef<WebWorkerMLCEngine | null>(null)
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  // Keep the newest text in view while an answer streams in.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [messages])

  // After the panel closes, put focus back on the button that opened it. This runs after
  // React has rendered the button again; doing it in close() would be too early.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) openButton.current?.focus()
    wasOpen.current = open
  }, [open])

  // Stop a running answer if the panel goes away, for example on logout.
  useEffect(() => () => abort.current?.abort(), [])

  const modelId: BrowserModelId | null | undefined = device.data
  const mode = status.data?.enabled ? 'server' : status.data?.browser && modelId ? 'browser' : null
  if (!mode || !status.data) return null
  const browserReady = mode === 'browser' && setup.state === 'ready'
  const canAsk = mode === 'server' || browserReady

  function startModel(id: BrowserModelId) {
    setSetup({ state: 'loading', progress: { progress: 0, text: 'Starting…' } })
    loadModel(id, (progress) => setSetup({ state: 'loading', progress }))
      .then((model) => {
        engine.current = model
        setSetup({ state: 'ready' })
      })
      .catch(() =>
        setSetup({
          state: 'error',
          message:
            'The AI model couldn’t start on this device. It needs a recent browser and about ' +
            '2 GB of free graphics memory. Close other tabs and try again.',
        }),
      )
  }

  async function openPanel() {
    setOpen(true)
    if (mode !== 'browser' || !modelId || setup.state !== 'checking') return
    // A downloaded model loads straight away. Otherwise ask first: it is a large download.
    const downloaded = await isModelDownloaded(modelId).catch(() => false)
    if (downloaded) startModel(modelId)
    else setSetup({ state: 'download' })
  }

  async function deleteModel() {
    if (!modelId) return
    engine.current = null
    setSetup({ state: 'download' })
    await removeModel(modelId).catch(() => {})
  }

  /** Browser mode: plan on this device, facts from the server, answer on this device. */
  async function askInBrowser(text: string, history: ChatTurn[], signal: AbortSignal) {
    const model = engine.current
    if (!model) throw new Error('not loaded')
    const plan = await preparePlan(text, history, signal)
    const planText = await generatePlan(model, plan.messages, plan.schema, signal)
    const answer = await prepareAnswer(text, history, planText, signal)
    if (answer.reply) {
      const reply = answer.reply
      updateLast((m) => ({ ...m, content: reply }))
      return
    }
    const scope = answer.scope ?? undefined
    updateLast((m) => ({ ...m, scope }))
    await streamAnswer(
      model,
      answer.messages ?? [],
      (piece) => updateLast((m) => ({ ...m, content: m.content + piece })),
      signal,
    )
  }

  function updateLast(change: (message: ChatMessage) => ChatMessage) {
    setMessages((current) => {
      const last = current.at(-1)
      return last ? [...current.slice(0, -1), change(last)] : current
    })
  }

  async function ask(question: string) {
    const text = question.trim()
    if (!text || busy || !canAsk) return
    const history = historyOf(messages)
    setMessages((current) => [
      ...current,
      { role: 'user', content: text },
      { role: 'assistant', content: '' },
    ])
    setInput('')
    setBusy(true)
    const controller = new AbortController()
    abort.current = controller
    try {
      if (mode === 'browser') {
        await askInBrowser(text, history, controller.signal)
      } else {
        await streamChat(
          text,
          history,
          (event) => {
            if (event.type === 'scope') updateLast((m) => ({ ...m, scope: event.text }))
            if (event.type === 'token') {
              updateLast((m) => ({ ...m, content: m.content + event.text }))
            }
            if (event.type === 'error') updateLast((m) => ({ ...m, error: event.message }))
          },
          controller.signal,
        )
      }
    } catch (error) {
      if (controller.signal.aborted) {
        updateLast((m) => ({ ...m, stopped: true }))
      } else {
        const fallback = mode === 'browser' ? MODEL_FAILED : 'Something went wrong.'
        const message = error instanceof ApiError ? error.message : fallback
        updateLast((m) => ({ ...m, error: message }))
      }
    } finally {
      abort.current = null
      setBusy(false)
      inputRef.current?.focus()
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void ask(input)
  }

  function close() {
    setOpen(false)
  }

  if (!open) {
    return (
      <button
        ref={openButton}
        type="button"
        className="btn btn-primary fixed right-4 bottom-5 z-10 rounded-full shadow-lg sm:right-6"
        onClick={() => void openPanel()}
      >
        <Sparkles aria-hidden className="size-4" />
        Ask AI
      </button>
    )
  }

  return (
    <section
      role="dialog"
      aria-labelledby={titleId}
      className="fixed inset-y-0 right-0 z-20 flex w-full flex-col border-l border-line bg-surface text-ink shadow-xl sm:max-w-md"
      onKeyDown={(event) => {
        if (event.key === 'Escape') close()
      }}
    >
      <header className="flex items-center gap-2 border-b border-line px-4 py-2">
        <Sparkles aria-hidden className="size-5 text-accent" />
        <h2 id={titleId} className="font-semibold">
          Ask about your spending
        </h2>
        <button type="button" className="btn-icon ml-auto" onClick={close} aria-label="Close">
          <X aria-hidden className="size-5" />
        </button>
      </header>

      <div ref={log} role="log" aria-live="polite" className="flex-1 space-y-4 overflow-y-auto p-4">
        {mode === 'server' && !status.data.ready && (
          <p role="alert" className="flex gap-2 rounded-lg bg-tint p-3 text-sm">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
            The AI model isn’t running. Start Ollama, then try again.
          </p>
        )}
        {mode === 'browser' && !browserReady && (
          <div className="rounded-lg border border-line p-4 text-sm">
            <p className="font-semibold">Run the assistant on this device</p>
            <p className="mt-1 text-muted">
              The AI model runs inside this browser, using your graphics chip. Your expenses are
              not sent to any AI company.
            </p>
            {setup.state === 'checking' && (
              <p className="mt-3 flex items-center gap-2 text-muted">
                <Spinner label="Checking" /> Checking this device…
              </p>
            )}
            {setup.state === 'download' && (
              <>
                <p className="mt-2 text-muted">
                  First, a one-time download of about {MODEL_DOWNLOAD_MB} MB. Use Wi-Fi if you can.
                  It needs about 2 GB of free graphics memory.
                </p>
                <button
                  type="button"
                  className="btn btn-primary mt-3 w-full"
                  onClick={() => modelId && startModel(modelId)}
                >
                  <Download aria-hidden className="size-4" />
                  Download AI model ({MODEL_DOWNLOAD_MB} MB)
                </button>
              </>
            )}
            {setup.state === 'loading' && (
              <div className="mt-3">
                <progress
                  className="h-2 w-full accent-accent"
                  max={1}
                  value={setup.progress.progress}
                  aria-label="Loading the AI model"
                />
                <p className="mt-1 text-xs break-words text-muted">
                  {Math.round(setup.progress.progress * 100)}% · {setup.progress.text}
                </p>
              </div>
            )}
            {setup.state === 'error' && (
              <>
                <p role="alert" className="mt-3 flex gap-2 text-danger">
                  <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {setup.message}
                </p>
                <button
                  type="button"
                  className="btn btn-secondary mt-3 w-full"
                  onClick={() => modelId && startModel(modelId)}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}
        {messages.length === 0 && canAsk && (
          <div>
            <p className="text-sm text-muted">
              Ask a question about your expenses.{' '}
              {mode === 'browser'
                ? 'Answers come from an AI model running in this browser, and can be wrong.'
                : 'Answers come from an AI model running on your own server, and can be wrong.'}
            </p>
            <ul className="mt-4 space-y-2">
              {SUGGESTIONS.map((suggestion) => (
                <li key={suggestion}>
                  <button
                    type="button"
                    className="w-full rounded-lg border border-line px-3 py-2 text-left text-sm hover:bg-tint"
                    onClick={() => void ask(suggestion)}
                  >
                    {suggestion}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((message, index) =>
          message.role === 'user' ? (
            <p
              key={index}
              className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-accent px-3 py-2 text-sm whitespace-pre-wrap text-on-accent"
            >
              {message.content}
            </p>
          ) : (
            <div key={index} className="max-w-[90%]">
              {/* Plain text only: the model's output is never treated as HTML. */}
              {message.content && (
                <p className="rounded-2xl rounded-bl-sm bg-tint px-3 py-2 text-sm whitespace-pre-wrap">
                  {message.content}
                </p>
              )}
              {!message.content && !message.error && !message.stopped && (
                <p className="flex items-center gap-2 text-sm text-muted">
                  <Spinner label="Thinking" />
                  Thinking…
                </p>
              )}
              {message.error && (
                <p role="alert" className="mt-1 flex gap-2 text-sm text-danger">
                  <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {message.error}
                </p>
              )}
              {message.stopped && <p className="mt-1 text-xs text-muted">Stopped.</p>}
              {message.scope && !message.error && (
                <p className="mt-1 text-xs text-muted">Looked at: {message.scope}</p>
              )}
            </div>
          ),
        )}
      </div>

      <form onSubmit={submit} className="flex items-end gap-2 border-t border-line p-3">
        <label htmlFor={`${titleId}-input`} className="sr-only">
          Your question
        </label>
        <textarea
          ref={inputRef}
          id={`${titleId}-input`}
          autoFocus
          rows={1}
          maxLength={MAX_LENGTH}
          value={input}
          disabled={!canAsk}
          placeholder={canAsk ? 'Ask about your expenses' : 'Set up the AI model first'}
          className="field h-auto min-h-11 resize-none py-2.5"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter starts a new line.
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void ask(input)
            }
          }}
        />
        {busy ? (
          <button
            type="button"
            className="btn btn-secondary px-3"
            onClick={() => abort.current?.abort()}
            aria-label="Stop"
          >
            <Square aria-hidden className="size-4" />
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn-primary px-3"
            disabled={!input.trim() || !canAsk}
            aria-label="Send"
          >
            <SendHorizontal aria-hidden className="size-4" />
          </button>
        )}
      </form>
      {browserReady && !busy && (
        <p className="px-3 pb-2 text-center text-xs text-muted">
          Running on this device.{' '}
          <button type="button" className="underline" onClick={() => void deleteModel()}>
            Remove AI model from this device
          </button>
        </p>
      )}
    </section>
  )
}
