export const PET_POSE_KEYS = [
  'idle',
  'walk',
  'sleep',
  'beg',
  'eat',
  'munch',
  'bathe',
  'soak',
  'swim',
  'zen',
  'play',
  'held'
] as const

export type PetPoseKey = (typeof PET_POSE_KEYS)[number]

export const PET_ATLAS_VERSION = 1
export const PET_ATLAS_IMAGE_NAME = 'atlas.png'
export const PET_ATLAS_ALTERNATE_IMAGE_NAME = 'atlas.next.png'
export type PetAtlasImageName =
  | typeof PET_ATLAS_IMAGE_NAME
  | typeof PET_ATLAS_ALTERNATE_IMAGE_NAME
export const PET_ATLAS_MAX_FRAMES_PER_ACTION = 8
export const PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH = 500
export const PET_ATLAS_PREFERRED_TEXTURE_SIZE = 4096
export const PET_ATLAS_MAX_TEXTURE_SIZE = 8192
export const PET_ATLAS_DEFAULT_FRAME_DURATION_MS = 240

export interface PetAtlasBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface PetAtlasFrame extends PetAtlasBounds {
  durationMs: number
  subjectBounds: PetAtlasBounds
}

export interface PetAtlasAnimation {
  loop: boolean
  description?: string
  frames: PetAtlasFrame[]
}

export interface PetAtlasDescriptor {
  image: PetAtlasImageName
  width: number
  height: number
  anchor: 'bottom-center'
  layout: 'action-rows'
}

export interface PetAtlasDocument {
  name: string
  subject?: string
  modelId?: string
  createdAt?: number
  updatedAt?: number
  builtin?: boolean
  assetVersion?: number
  spriteNormalizationVersion?: number
  atlasVersion: typeof PET_ATLAS_VERSION
  atlas: PetAtlasDescriptor
  animations: Partial<Record<PetPoseKey, PetAtlasAnimation>> & {
    idle: PetAtlasAnimation
  }
}

export type PetAtlasSourceFrame =
  | {
      kind: 'file'
      path: string
      durationMs?: number
    }
  | {
      kind: 'atlas'
      pose: PetPoseKey
      frameIndex: number
      durationMs?: number
    }

export interface PetAtlasPackAnimation {
  loop: boolean
  description?: string
  frames: PetAtlasSourceFrame[]
}

export type PetAtlasSourceAtlas =
  | {
      kind: 'file'
      path: string
      manifest: PetAtlasDocument
    }
  | {
      kind: 'base64'
      data: string
      manifest: PetAtlasDocument
    }

export interface PetAtlasPackMetadata {
  name: string
  subject?: string
  modelId?: string
  createdAt?: number
  updatedAt?: number
  builtin?: boolean
  assetVersion?: number
  spriteNormalizationVersion?: number
}

export interface PetAtlasPackArgs {
  outputDir: string
  metadata: PetAtlasPackMetadata
  sourceAtlas?: PetAtlasSourceAtlas
  animations: Partial<Record<PetPoseKey, PetAtlasPackAnimation>>
}

export interface PetAtlasPackResponse {
  manifest?: PetAtlasDocument
  atlasPath?: string
  manifestPath?: string
  error?: string
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`)
  }
  return value as Record<string, unknown>
}

function requireInteger(value: unknown, label: string, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}.`)
  }
  return value as number
}

function parseBounds(
  value: unknown,
  label: string,
  containerWidth: number,
  containerHeight: number
): PetAtlasBounds {
  const record = requireRecord(value, label)
  const x = requireInteger(record.x, `${label}.x`, 0, containerWidth)
  const y = requireInteger(record.y, `${label}.y`, 0, containerHeight)
  const width = requireInteger(record.width, `${label}.width`, 1, containerWidth)
  const height = requireInteger(record.height, `${label}.height`, 1, containerHeight)
  if (x + width > containerWidth || y + height > containerHeight) {
    throw new Error(`${label} exceeds its container bounds.`)
  }
  return { x, y, width, height }
}

function rectanglesOverlap(left: PetAtlasBounds, right: PetAtlasBounds): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  )
}

/**
 * 所有入口都通过同一个严格解析器，避免损坏的坐标在 CSS 切帧或 Canvas 裁图时越界。
 */
export function parsePetAtlasDocument(value: unknown): PetAtlasDocument {
  const root = requireRecord(value, 'Pet atlas manifest')
  if (root.atlasVersion !== PET_ATLAS_VERSION) {
    throw new Error(`Unsupported pet atlas version: ${String(root.atlasVersion)}`)
  }
  if (typeof root.name !== 'string' || !root.name.trim()) {
    throw new Error('Pet atlas manifest requires a non-empty name.')
  }

  const atlasRecord = requireRecord(root.atlas, 'atlas')
  const atlasImage = atlasRecord.image
  if (
    atlasImage !== PET_ATLAS_IMAGE_NAME &&
    atlasImage !== PET_ATLAS_ALTERNATE_IMAGE_NAME
  ) {
    throw new Error(
      `Pet atlas image must be ${PET_ATLAS_IMAGE_NAME} or ${PET_ATLAS_ALTERNATE_IMAGE_NAME}.`
    )
  }
  if (atlasRecord.anchor !== 'bottom-center') {
    throw new Error('Pet atlas anchor must be bottom-center.')
  }
  if (atlasRecord.layout !== 'action-rows') {
    throw new Error('Pet atlas layout must place each action on its own row.')
  }
  const atlasWidth = requireInteger(
    atlasRecord.width,
    'atlas.width',
    1,
    PET_ATLAS_MAX_TEXTURE_SIZE
  )
  const atlasHeight = requireInteger(
    atlasRecord.height,
    'atlas.height',
    1,
    PET_ATLAS_MAX_TEXTURE_SIZE
  )

  const animationRecord = requireRecord(root.animations, 'animations')
  for (const pose of Object.keys(animationRecord)) {
    if (!(PET_POSE_KEYS as readonly string[]).includes(pose)) {
      throw new Error(`Unknown pet atlas action: ${pose}`)
    }
  }
  const animations: Partial<Record<PetPoseKey, PetAtlasAnimation>> = {}
  const occupiedFrames: Array<{ pose: PetPoseKey; frame: PetAtlasFrame }> = []
  let previousActionRowBottom = -1

  for (const pose of PET_POSE_KEYS) {
    const rawAnimation = animationRecord[pose]
    if (rawAnimation === undefined) continue
    const animation = requireRecord(rawAnimation, `animations.${pose}`)
    if (!Array.isArray(animation.frames)) {
      throw new Error(`animations.${pose}.frames must be an array.`)
    }
    if (
      animation.frames.length < 1 ||
      animation.frames.length > PET_ATLAS_MAX_FRAMES_PER_ACTION
    ) {
      throw new Error(
        `animations.${pose} must contain 1-${PET_ATLAS_MAX_FRAMES_PER_ACTION} frames.`
      )
    }
    if (typeof animation.loop !== 'boolean') {
      throw new Error(`animations.${pose}.loop must be a boolean.`)
    }
    if (
      animation.description !== undefined &&
      (typeof animation.description !== 'string' ||
        animation.description.length > PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH)
    ) {
      throw new Error(
        `animations.${pose}.description must be a string up to ${PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH} characters.`
      )
    }
    const description =
      typeof animation.description === 'string' ? animation.description.trim() : ''

    const frames = animation.frames.map((rawFrame, index) => {
      const label = `animations.${pose}.frames[${index}]`
      const frameRecord = requireRecord(rawFrame, label)
      const atlasBounds = parseBounds(frameRecord, label, atlasWidth, atlasHeight)
      const durationMs = requireInteger(frameRecord.durationMs, `${label}.durationMs`, 16, 60_000)
      const subjectBounds = parseBounds(
        frameRecord.subjectBounds,
        `${label}.subjectBounds`,
        atlasBounds.width,
        atlasBounds.height
      )
      return { ...atlasBounds, durationMs, subjectBounds }
    })
    const rowBottom = frames[0].y + frames[0].height
    if (frames.some((frame) => frame.y + frame.height !== rowBottom)) {
      throw new Error(`animations.${pose} frames must share one bottom-aligned atlas row.`)
    }
    const rowTop = Math.min(...frames.map((frame) => frame.y))
    if (rowTop <= previousActionRowBottom) {
      throw new Error('Pet atlas action rows must follow the canonical action order.')
    }
    for (let index = 1; index < frames.length; index += 1) {
      if (frames[index].x <= frames[index - 1].x) {
        throw new Error(`animations.${pose} frames must be ordered from left to right.`)
      }
    }
    previousActionRowBottom = rowBottom
    animations[pose] = {
      loop: animation.loop,
      ...(description ? { description } : {}),
      frames
    }
    for (const frame of frames) occupiedFrames.push({ pose, frame })
  }

  if (!animations.idle) throw new Error('Pet atlas manifest requires an idle animation.')
  for (let left = 0; left < occupiedFrames.length; left += 1) {
    for (let right = left + 1; right < occupiedFrames.length; right += 1) {
      if (rectanglesOverlap(occupiedFrames[left].frame, occupiedFrames[right].frame)) {
        throw new Error(
          `Pet atlas frames overlap: ${occupiedFrames[left].pose} and ${occupiedFrames[right].pose}.`
        )
      }
    }
  }

  return {
    name: root.name.trim(),
    ...(typeof root.subject === 'string' ? { subject: root.subject } : {}),
    ...(typeof root.modelId === 'string' ? { modelId: root.modelId } : {}),
    ...(typeof root.createdAt === 'number' ? { createdAt: root.createdAt } : {}),
    ...(typeof root.updatedAt === 'number' ? { updatedAt: root.updatedAt } : {}),
    ...(typeof root.builtin === 'boolean' ? { builtin: root.builtin } : {}),
    ...(typeof root.assetVersion === 'number' ? { assetVersion: root.assetVersion } : {}),
    ...(typeof root.spriteNormalizationVersion === 'number'
      ? { spriteNormalizationVersion: root.spriteNormalizationVersion }
      : {}),
    atlasVersion: PET_ATLAS_VERSION,
    atlas: {
      image: atlasImage,
      width: atlasWidth,
      height: atlasHeight,
      anchor: 'bottom-center',
      layout: 'action-rows'
    },
    animations: animations as PetAtlasDocument['animations']
  }
}
