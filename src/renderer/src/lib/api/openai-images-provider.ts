import type {
  ImageErrorCode,
  ProviderConfig,
  StreamEvent,
  UnifiedMessage,
  ContentBlock,
  ImageBlock
} from './types'
import { ipcClient } from '../ipc/ipc-client'
import { IPC } from '../ipc/channels'
import { agentBridge } from '../ipc/agent-bridge'

const OPENAI_IMAGES_NATIVE_TIMEOUT_MS = 10 * 60 * 1000

interface Base64ImageInput {
  dataUrl: string
  mediaType?: string
}

export interface NativeImageReference {
  dataUrl: string
  mediaType?: string
}

/** Inpaint/outpaint mask: transparent pixels mark the region to regenerate. */
export interface NativeImageEditRequest {
  maskDataUrl: string
  maskMediaType?: string
}

interface GeneratedImage {
  sourceType: 'base64' | 'url' | 'file'
  data: string
  mediaType: string
}

export type GeneratedImagePurpose = 'pet-dream'

interface NativeOpenAIImagesResult {
  error?: unknown
  images?: Array<{
    sourceType?: string
    data?: string
    mediaType?: string
  }>
}

function readNativeImagesError(result: unknown): string | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null
  const error = (result as NativeOpenAIImagesResult).error
  if (typeof error === 'string' && error.trim()) return error.trim()
  if (!error || typeof error !== 'object' || Array.isArray(error)) return null

  for (const key of ['message', 'code', 'type'] as const) {
    const value = (error as Record<string, unknown>)[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function normalizeImageProviderError(error: unknown): { code: ImageErrorCode; message: string } {
  return {
    code: 'unknown',
    message: error instanceof Error ? error.message : String(error)
  }
}

function normalizeNativeImagesResult(result: unknown): GeneratedImage[] {
  const payload = result as NativeOpenAIImagesResult | null
  const images = Array.isArray(payload?.images) ? payload.images : []
  return images
    .map((image): GeneratedImage | null => {
      if (!image || typeof image.data !== 'string' || !image.data.trim()) return null
      const sourceType =
        image.sourceType === 'url' ? 'url' : image.sourceType === 'file' ? 'file' : 'base64'
      return {
        sourceType,
        data: image.data,
        mediaType:
          typeof image.mediaType === 'string' && image.mediaType ? image.mediaType : 'image/png'
      }
    })
    .filter((image): image is GeneratedImage => Boolean(image))
}

async function requestNativeImages(args: {
  config: ProviderConfig
  prompt: string
  images: Base64ImageInput[]
  edit?: NativeImageEditRequest
}): Promise<GeneratedImage[]> {
  const initialized = await agentBridge.initialize()
  if (!initialized) {
    throw new Error('Native worker unavailable for image generation.')
  }

  const result = await agentBridge.request(
    'openai-images/generate',
    {
      provider: args.config,
      prompt: args.prompt,
      images: args.images,
      ...(args.edit
        ? {
            action: 'edit',
            mask: { dataUrl: args.edit.maskDataUrl, mediaType: args.edit.maskMediaType }
          }
        : {})
    },
    OPENAI_IMAGES_NATIVE_TIMEOUT_MS
  )
  // WorkerResponse.Error 目前通过 result.error 返回，而不是协议顶层 error。
  // 若不主动识别，真实的 HTTP/鉴权错误会被误报成“没有图片输出”。
  const nativeError = readNativeImagesError(result)
  if (nativeError) throw new Error(nativeError)

  const images = normalizeNativeImagesResult(result)
  if (images.length === 0) {
    throw new Error('Native image generation returned no image output.')
  }
  return images
}

function waitForImageRequest<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return request
  if (signal.aborted) return Promise.reject(new Error('Image request was cancelled'))

  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(new Error('Image request was cancelled'))
    signal.addEventListener('abort', abort, { once: true })
    void request.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function persistGeneratedImage(
  image: GeneratedImage,
  purpose?: GeneratedImagePurpose,
  dreamText?: string
): Promise<ImageBlock> {
  const fallback: ImageBlock = {
    type: 'image',
    source:
      image.sourceType === 'base64'
        ? { type: 'base64', mediaType: image.mediaType, data: image.data }
        : image.sourceType === 'url'
          ? { type: 'url', url: image.data }
          : { type: 'base64', mediaType: image.mediaType, filePath: image.data }
  }

  try {
    if (purpose === 'pet-dream' && !dreamText?.trim()) {
      throw new Error('Pet dream persistence requires non-empty dream text')
    }
    const result = (await ipcClient.invoke(IPC.IMAGE_PERSIST_GENERATED, {
      ...(image.sourceType === 'base64'
        ? { data: image.data, mediaType: image.mediaType }
        : image.sourceType === 'url'
          ? { url: image.data }
          : { filePath: image.data, mediaType: image.mediaType }),
      ...(purpose ? { purpose } : {}),
      ...(purpose === 'pet-dream' ? { dreamText } : {})
    })) as {
      filePath?: string
      mediaType?: string
      data?: string
      error?: string
    }

    if (result?.error || !result?.data) {
      if (purpose) {
        throw new Error(result?.error || 'Generated image persistence returned no data')
      }
      if (result?.error) {
        console.warn('[OpenAI Images Provider] Failed to persist generated image:', result.error)
      }
      return fallback
    }

    return {
      type: 'image',
      source: {
        type: 'base64',
        mediaType: result.mediaType || image.mediaType || 'image/png',
        data: result.data,
        filePath: result.filePath
      }
    }
  } catch (error) {
    console.warn('[OpenAI Images Provider] Failed to persist generated image:', error)
    if (purpose) throw error
    return fallback
  }
}

/**
 * 生成并持久化一张图片，供不需要完整聊天流事件的后台功能复用。
 * AbortSignal 会立即结束调用方等待；底层模型请求可能仍在收尾，但不会再落盘迟到结果。
 */
export async function generateNativeOpenAIImage(args: {
  prompt: string
  config: ProviderConfig
  signal?: AbortSignal
  purpose?: GeneratedImagePurpose
  /** Full dream text persisted beside a pet-dream image under the same file name. */
  dreamText?: string
  referenceImage?: NativeImageReference
}): Promise<ImageBlock> {
  const results = await waitForImageRequest(
    requestNativeImages({
      config: args.config,
      prompt: args.prompt,
      images: args.referenceImage ? [args.referenceImage] : []
    }),
    args.signal
  )
  if (args.signal?.aborted) throw new Error('Image request was cancelled')
  const image = await persistGeneratedImage(results[0], args.purpose, args.dreamText)
  if (args.purpose && !image.source.filePath) {
    throw new Error('Generated image was not persisted to a local file')
  }
  return image
}

export async function* streamNativeOpenAIImages(args: {
  messages: UnifiedMessage[]
  config: ProviderConfig
  signal?: AbortSignal
  edit?: NativeImageEditRequest
}): AsyncIterable<StreamEvent> {
  const requestStartedAt = Date.now()
  let firstImageAt: number | null = null

  console.log('[OpenAI Images Provider] native image request start:', {
    type: args.config.type,
    model: args.config.model,
    baseUrl: args.config.baseUrl
  })

  try {
    yield { type: 'message_start' }

    const lastUserMessage = [...args.messages].reverse().find((m) => m.role === 'user')
    if (!lastUserMessage) {
      throw new Error('No user message found')
    }

    let textPrompt = ''
    const imageInputs: Base64ImageInput[] = []

    if (typeof lastUserMessage.content === 'string') {
      textPrompt = lastUserMessage.content
    } else {
      const contentBlocks = lastUserMessage.content as ContentBlock[]
      for (const block of contentBlocks) {
        if (block.type === 'text') {
          textPrompt += block.text
        } else if (block.type === 'image') {
          const imgBlock = block as ImageBlock
          if (imgBlock.source.type === 'base64') {
            imageInputs.push({
              dataUrl: `data:${imgBlock.source.mediaType || 'image/png'};base64,${imgBlock.source.data}`,
              mediaType: imgBlock.source.mediaType
            })
          }
        }
      }
    }

    if (!textPrompt.trim()) {
      textPrompt = 'Edit this image'
    }

    if (args.signal?.aborted) {
      throw new Error('Image request was cancelled')
    }

    const results = await waitForImageRequest(
      requestNativeImages({
        config: args.config,
        prompt: textPrompt,
        images: imageInputs,
        edit: args.edit
      }),
      args.signal
    )

    for (const img of results) {
      if (args.signal?.aborted) throw new Error('Image request was cancelled')
      if (firstImageAt === null) firstImageAt = Date.now()
      const imageBlock = await persistGeneratedImage(img)
      yield { type: 'image_generated', imageBlock }
    }

    const requestCompletedAt = Date.now()
    yield {
      type: 'message_end',
      stopReason: 'stop',
      timing: {
        totalMs: requestCompletedAt - requestStartedAt,
        ttftMs: firstImageAt
          ? firstImageAt - requestStartedAt
          : requestCompletedAt - requestStartedAt
      }
    }
  } catch (error) {
    const normalizedError = normalizeImageProviderError(error)
    console.error('[OpenAI Images Provider] Error:', normalizedError.message, error)

    yield {
      type: 'image_error',
      imageError: {
        code: normalizedError.code,
        message: normalizedError.message
      }
    }

    const requestCompletedAt = Date.now()
    yield {
      type: 'message_end',
      stopReason: 'error',
      timing: {
        totalMs: requestCompletedAt - requestStartedAt,
        ttftMs: firstImageAt
          ? firstImageAt - requestStartedAt
          : requestCompletedAt - requestStartedAt
      }
    }

    return
  }
}
