import { generateNativeOpenAIImage } from '@renderer/lib/api/openai-images-provider'
import { useProviderStore } from '@renderer/stores/provider-store'
import type { PetDreamResult } from './pet-proactive'

export const PET_DREAM_IMAGE_TIMEOUT_MS = 90_000

function buildPetDreamImagePrompt(dream: PetDreamResult): string {
  return [
    'Create one compact storybook illustration of the exact dream described below.',
    'The dream belongs to a desktop pet. Show the pet as the main character whenever its actions are described.',
    'Preserve the concrete setting, characters, objects, events, and emotional tone from the dream.',
    'Do not invent a later event, alternate ending, second scene, collage, text, caption, speech bubble, or UI.',
    `Primary emotion: ${dream.emotion}`,
    `Dream:\n${dream.dream}`
  ].join('\n')
}

/**
 * 绘图属于梦境的增强层：没有图片模型、超时或生成失败时只返回 null，
 * 不能阻断梦话展示、情绪结算或后续梦境排期。
 */
export async function drawPetDream(
  dream: PetDreamResult,
  parentSignal?: AbortSignal
): Promise<string | null> {
  const config = useProviderStore.getState().getImageProviderConfig()
  if (!config || parentSignal?.aborted) return null

  const controller = new AbortController()
  let timedOut = false
  const abortFromParent = (): void => controller.abort()
  parentSignal?.addEventListener('abort', abortFromParent, { once: true })
  const timeout = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, PET_DREAM_IMAGE_TIMEOUT_MS)

  try {
    const image = await generateNativeOpenAIImage({
      prompt: buildPetDreamImagePrompt(dream),
      config,
      signal: controller.signal,
      purpose: 'pet-dream'
    })
    return image.source.filePath ?? null
  } catch (error) {
    if (!parentSignal?.aborted && !timedOut) {
      console.warn('[Pet] dream image generation failed:', error)
    }
    return null
  } finally {
    window.clearTimeout(timeout)
    parentSignal?.removeEventListener('abort', abortFromParent)
  }
}
