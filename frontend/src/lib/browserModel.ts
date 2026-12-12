/**
 * The in-browser model (WebLLM + WebGPU). WebLLM is a large library, so it is imported only
 * when the user opens the AI assistant, never on a normal page load.
 *
 * The model files come from Hugging Face and are cached by the browser after the first
 * download. Only prompts prepared by our server go into the model, and nothing it writes
 * leaves this device.
 */
import type { InitProgressReport, WebWorkerMLCEngine } from '@mlc-ai/web-llm'
import type { BrowserModelId } from './webgpu'

export interface PromptMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type LoadProgress = Pick<InitProgressReport, 'progress' | 'text'>

let engine: Promise<WebWorkerMLCEngine> | null = null

export async function isModelDownloaded(modelId: BrowserModelId): Promise<boolean> {
  const { hasModelInCache } = await import('@mlc-ai/web-llm')
  return hasModelInCache(modelId)
}

/** Download the model if needed, then load it into graphics memory. Safe to call again. */
export function loadModel(
  modelId: BrowserModelId,
  onProgress: (report: LoadProgress) => void,
): Promise<WebWorkerMLCEngine> {
  engine ??= import('@mlc-ai/web-llm')
    .then(({ CreateWebWorkerMLCEngine }) =>
      CreateWebWorkerMLCEngine(
        new Worker(new URL('./browserModel.worker.ts', import.meta.url), { type: 'module' }),
        modelId,
        { initProgressCallback: onProgress },
      ),
    )
    .catch((error: unknown) => {
      engine = null // let the user try again
      throw error
    })
  return engine
}

/** Free graphics memory and delete the downloaded files from this browser. */
export async function removeModel(modelId: BrowserModelId): Promise<void> {
  const loaded = engine
  engine = null
  if (loaded) await (await loaded.catch(() => null))?.unload()
  const { deleteModelAllInfoInCache } = await import('@mlc-ai/web-llm')
  await deleteModelAllInfoInCache(modelId)
}

function stopOnAbort(model: WebWorkerMLCEngine, signal: AbortSignal) {
  const stop = () => void model.interruptGenerate()
  signal.addEventListener('abort', stop, { once: true })
  return () => signal.removeEventListener('abort', stop)
}

/** The planner step: a reply forced into the JSON schema's shape by WebLLM's grammar engine. */
export async function generatePlan(
  model: WebWorkerMLCEngine,
  messages: PromptMessage[],
  schema: object,
  signal: AbortSignal,
): Promise<string> {
  const cleanup = stopOnAbort(model, signal)
  try {
    const reply = await model.chat.completions.create({
      messages,
      temperature: 0,
      max_tokens: 80,
      response_format: { type: 'json_object', schema: JSON.stringify(schema) },
      extra_body: { enable_thinking: false }, // Qwen 3's slow "thinking" step, off as on Ollama
    })
    signal.throwIfAborted()
    return reply.choices[0]?.message.content ?? ''
  } finally {
    cleanup()
  }
}

/** The writer step, streamed piece by piece. */
export async function streamAnswer(
  model: WebWorkerMLCEngine,
  messages: PromptMessage[],
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const cleanup = stopOnAbort(model, signal)
  try {
    const chunks = await model.chat.completions.create({
      messages,
      temperature: 0.2,
      max_tokens: 300,
      stream: true,
      extra_body: { enable_thinking: false },
    })
    let pending = ''
    let started = false
    for await (const chunk of chunks) {
      signal.throwIfAborted()
      const text = chunk.choices[0]?.delta.content ?? ''
      if (started) {
        if (text) onText(text)
        continue
      }
      // Some Qwen 3 builds still emit an empty "<think></think>" block first: skip it.
      pending += text
      const head = pending.trimStart()
      const thinkEnd = pending.indexOf('</think>')
      if ('<think>'.startsWith(head)) continue // still could be the start of the tag
      if (head.startsWith('<think>') && thinkEnd === -1) continue
      started = true
      const visible = (thinkEnd === -1 ? pending : pending.slice(thinkEnd + 8)).trimStart()
      if (visible) onText(visible)
    }
    signal.throwIfAborted()
    // A very short answer may have ended while it still looked like a possible tag.
    if (!started && pending.trim() && !pending.includes('<think>')) onText(pending.trim())
  } finally {
    cleanup()
  }
}
