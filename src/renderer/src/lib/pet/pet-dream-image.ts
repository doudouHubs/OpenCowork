import defaultPetIdleReference from '@renderer/assets/pet/capy-idle.png?inline'
import {
  generateNativeOpenAIImage,
  type NativeImageReference
} from '@renderer/lib/api/openai-images-provider'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { usePetSkinStore } from '@renderer/stores/pet-skin-store'
import { useProviderStore } from '@renderer/stores/provider-store'
import type { PetDreamResult } from './pet-proactive'

export const PET_DREAM_IMAGE_TIMEOUT_MS = 90_000

async function resolveCurrentPetReference(): Promise<NativeImageReference | null> {
  // 未水合时无法判断 null 是“默认皮肤”还是“配置尚未回来”，严格模式只能暂缓绘图。
  if (!usePetSkinStore.persist.hasHydrated()) return null
  const { activeSkinId, skins } = usePetSkinStore.getState()
  if (!activeSkinId) {
    // ?inline 保证开发与打包环境都能把内置形象直接交给 Native Worker，不依赖 file:// 读取。
    return defaultPetIdleReference.startsWith('data:')
      ? { dataUrl: defaultPetIdleReference, mediaType: 'image/png' }
      : null
  }

  const skin = skins.find((candidate) => candidate.id === activeSkinId)
  if (!skin) return null
  // idle 最适合识别完整外形；不完整皮肤依次退到 sleep 和其他真实姿势，绝不换成默认角色。
  const referencePath =
    skin.poses.idle ?? skin.poses.sleep ?? Object.values(skin.poses).find(Boolean)
  if (!referencePath) return null

  try {
    const result = (await ipcClient.invoke('fs:read-file-binary', {
      path: referencePath
    })) as { data?: string; error?: string } | null
    if (!result?.data) return null
    const reference = {
      dataUrl: `data:image/png;base64,${result.data}`,
      mediaType: 'image/png'
    } satisfies NativeImageReference
    return reference
  } catch {
    return null
  }
}

function buildPetDreamImagePrompt(dream: PetDreamResult): string {
  return [
    'Create one compact storybook illustration of the exact dream described below.',
    ...(dream.selfAppears
      ? [
          'The input image is the exact identity reference for the desktop pet appearing in the dream.',
          'Preserve its species, face, body proportions, colors, markings, accessories, and character design. Change only its pose and the surrounding dream scene.',
          'Do not copy the reference background or treat the reference as the finished composition.'
        ]
      : ['The pet is not visible in this dream scene. Do not invent or add the pet as a character.']),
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
    const referenceImage = dream.selfAppears ? await resolveCurrentPetReference() : undefined
    // 自身出场却拿不到真实参考时必须停在纯文字层，不能退回无参考绘图制造错误形象。
    if (dream.selfAppears && !referenceImage) return null
    if (parentSignal?.aborted) return null
    const image = await generateNativeOpenAIImage({
      prompt: buildPetDreamImagePrompt(dream),
      config,
      signal: controller.signal,
      purpose: 'pet-dream',
      ...(referenceImage ? { referenceImage } : {})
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
