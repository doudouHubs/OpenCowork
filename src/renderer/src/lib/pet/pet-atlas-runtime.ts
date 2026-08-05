import defaultAtlasImage from '@renderer/assets/pet/atlas.png?inline'
import defaultAtlasManifest from '@renderer/assets/pet/pet.json'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import type { PetSkin } from '@renderer/stores/pet-skin-store'
import {
  parsePetAtlasDocument,
  type PetAtlasDocument,
  type PetPoseKey
} from '../../../../shared/pet-atlas'

export interface ResolvedPetAtlas {
  key: string
  src: string
  manifest: PetAtlasDocument
}

const atlasDataUrlCache = new Map<string, string>()
const extractedFrameCache = new Map<string, string>()

export function getPetAtlasRevision(manifest: PetAtlasDocument): string {
  return String(manifest.updatedAt ?? manifest.assetVersion ?? manifest.createdAt ?? 0)
}

export const DEFAULT_PET_ATLAS: ResolvedPetAtlas = {
  key: `builtin:capybara:${getPetAtlasRevision(parsePetAtlasDocument(defaultAtlasManifest))}`,
  src: defaultAtlasImage,
  manifest: parsePetAtlasDocument(defaultAtlasManifest)
}

export async function loadPetAtlasDataUrl(
  filePath: string,
  revision = '0'
): Promise<string | null> {
  const cacheKey = `${filePath}:${revision}`
  const cached = atlasDataUrlCache.get(cacheKey)
  if (cached) return cached
  try {
    const result = (await ipcClient.invoke('fs:read-file-binary', { path: filePath })) as {
      data?: string
      error?: string
    } | null
    if (!result?.data) return null
    const url = `data:image/png;base64,${result.data}`
    atlasDataUrlCache.set(cacheKey, url)
    return url
  } catch {
    return null
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to decode pet atlas image.'))
    image.src = src
  })
}

export async function resolvePetSkinAtlas(skin: PetSkin): Promise<ResolvedPetAtlas | null> {
  const revision = getPetAtlasRevision(skin.manifest)
  const src = await loadPetAtlasDataUrl(skin.atlasPath, revision)
  if (!src) return null
  try {
    const image = await loadImage(src)
    if (
      image.naturalWidth !== skin.manifest.atlas.width ||
      image.naturalHeight !== skin.manifest.atlas.height
    ) {
      console.warn(`[Pet] atlas dimensions do not match manifest: ${skin.atlasPath}`)
      return null
    }
    return { key: `skin:${skin.id}:${revision}`, src, manifest: skin.manifest }
  } catch {
    return null
  }
}

/** 只裁出指定动作的一帧，缩略图和图片模型都不会拿到整张精灵图。 */
export async function extractPetAtlasFrameDataUrl(
  atlas: ResolvedPetAtlas,
  pose: PetPoseKey = 'idle',
  frameIndex = 0
): Promise<string | null> {
  const animation = atlas.manifest.animations[pose] ?? atlas.manifest.animations.idle
  const frame = animation.frames[frameIndex] ?? animation.frames[0]
  const cacheKey = `${atlas.key}:${pose}:${frameIndex}`
  const cached = extractedFrameCache.get(cacheKey)
  if (cached) return cached
  try {
    const image = await loadImage(atlas.src)
    const canvas = document.createElement('canvas')
    canvas.width = frame.width
    canvas.height = frame.height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(
      image,
      frame.x,
      frame.y,
      frame.width,
      frame.height,
      0,
      0,
      frame.width,
      frame.height
    )
    const dataUrl = canvas.toDataURL('image/png')
    extractedFrameCache.set(cacheKey, dataUrl)
    return dataUrl
  } catch {
    return null
  }
}
