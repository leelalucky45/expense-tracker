/** Which build of Qwen3 1.7B this device can run in the browser, or null if none. */
export type BrowserModelId = 'Qwen3-1.7B-q4f16_1-MLC' | 'Qwen3-1.7B-q4f32_1-MLC'

/** From the model's files on Hugging Face. Both builds are the same size to download. */
export const MODEL_DOWNLOAD_MB = 984

/**
 * WebGPU lets web pages use the graphics chip. It needs a secure (https) page and a browser
 * that supports it. "shader-f16" means the GPU can do 16-bit maths, which allows the build that
 * needs less graphics memory (about 2.0 GB instead of 2.6 GB).
 */
export async function detectBrowserModel(): Promise<BrowserModelId | null> {
  // Older browsers have no navigator.gpu at all, whatever the type definitions say.
  const gpu = 'gpu' in navigator ? navigator.gpu : undefined
  if (!window.isSecureContext || !gpu) return null
  try {
    const adapter = await gpu.requestAdapter()
    if (!adapter) return null
    return adapter.features.has('shader-f16') ? 'Qwen3-1.7B-q4f16_1-MLC' : 'Qwen3-1.7B-q4f32_1-MLC'
  } catch {
    return null
  }
}
