// Runs the model in a background thread (a Web Worker), so the page stays responsive while
// the GPU generates text. The page talks to it through WebLLM's message protocol.
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm'

const handler = new WebWorkerMLCEngineHandler()
self.onmessage = (message: MessageEvent) => handler.onmessage(message)
