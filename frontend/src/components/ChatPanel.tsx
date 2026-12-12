import { useQuery } from '@tanstack/react-query'
import { CircleAlert, SendHorizontal, Sparkles, Square, X } from 'lucide-react'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { getAIStatus, streamChat, type ChatTurn } from '../lib/ai'
import { ApiError } from '../lib/api-error'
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

/** Earlier, finished turns to send with a question, so follow-ups like "and last month?" work. */
function historyOf(messages: ChatMessage[]): ChatTurn[] {
  return messages
    .filter((message) => message.content && !message.error && !message.stopped)
    .slice(-6)
    .map(({ role, content }) => ({ role, content: content.slice(0, 2000) }))
}

/**
 * The AI chat: a button at the bottom right that opens a side panel. It renders nothing when
 * the server has AI turned off, so the app looks the same as before. History lives only in
 * this component's state: it is never stored, and is gone after a reload or logout.
 */
export function ChatPanel({ userId }: { userId: string }) {
  const status = useQuery({
    queryKey: ['ai-status', userId],
    queryFn: ({ signal }) => getAIStatus(signal),
    staleTime: 60_000,
    retry: false,
  })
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

  if (!status.data?.enabled) return null

  function updateLast(change: (message: ChatMessage) => ChatMessage) {
    setMessages((current) => {
      const last = current.at(-1)
      return last ? [...current.slice(0, -1), change(last)] : current
    })
  }

  async function ask(question: string) {
    const text = question.trim()
    if (!text || busy) return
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
      await streamChat(
        text,
        history,
        (event) => {
          if (event.type === 'scope') updateLast((m) => ({ ...m, scope: event.text }))
          if (event.type === 'token') updateLast((m) => ({ ...m, content: m.content + event.text }))
          if (event.type === 'error') updateLast((m) => ({ ...m, error: event.message }))
        },
        controller.signal,
      )
    } catch (error) {
      if (controller.signal.aborted) {
        updateLast((m) => ({ ...m, stopped: true }))
      } else {
        const message = error instanceof ApiError ? error.message : 'Something went wrong.'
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
        onClick={() => setOpen(true)}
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
        {!status.data.ready && (
          <p role="alert" className="flex gap-2 rounded-lg bg-tint p-3 text-sm">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
            The AI model isn’t running. Start Ollama, then try again.
          </p>
        )}
        {messages.length === 0 && (
          <div>
            <p className="text-sm text-muted">
              Ask a question about your expenses. Answers come from an AI model running on your own
              server, and can be wrong.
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
          placeholder="Ask about your expenses"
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
            disabled={!input.trim()}
            aria-label="Send"
          >
            <SendHorizontal aria-hidden className="size-4" />
          </button>
        )}
      </form>
    </section>
  )
}
