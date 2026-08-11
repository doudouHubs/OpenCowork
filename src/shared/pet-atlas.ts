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
  'held',
  'report-time'
] as const

export type PetPoseKey = (typeof PET_POSE_KEYS)[number]
/** 动作 ID 允许扩展；内置动作仍由 PET_POSE_KEYS 提供稳定的默认顺序。 */
export type PetActionId = string

/**
 * 内置行为只描述产品已有的操作；manifest 还允许使用任意自定义行为 id。
 * 行为和动作解耦后，一个行为可以在进入时从多个动作中随机挑选一个。
 */
export const PET_BEHAVIOR_KEYS = [
  'feed',
  'idle',
  'walk',
  'sleep',
  'bathe',
  'soak',
  'swim',
  'zen',
  'play',
  'drag',
  'beg',
  'report-time'
] as const

export type PetBehaviorKey = (typeof PET_BEHAVIOR_KEYS)[number]
export const PET_ATLAS_MAX_BEHAVIORS = 64
export const PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH = 64
export const PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH = 80
export const PET_ATLAS_MAX_ACTIONS = 64
export const PET_ATLAS_MAX_ACTION_ID_LENGTH = 64
export const PET_ATLAS_MAX_ACTION_LABEL_LENGTH = 80

export function isValidPetActionId(actionId: string): boolean {
  return (
    actionId.length > 0 &&
    actionId.length <= PET_ATLAS_MAX_ACTION_ID_LENGTH &&
    /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(actionId)
  )
}

export function isBuiltinPetAction(actionId: string): actionId is PetPoseKey {
  return (PET_POSE_KEYS as readonly string[]).includes(actionId)
}

/** 将动作按内置顺序和自定义 ID 排序，保证 atlas 行布局跨保存/加载稳定。 */
export function getPetAtlasActionKeys<T>(
  animations: Partial<Record<PetActionId, T>>
): PetActionId[] {
  const available = new Set(Object.keys(animations))
  const builtin = PET_POSE_KEYS.filter((actionId) => available.has(actionId))
  const custom = Object.keys(animations)
    .filter((actionId) => !(PET_POSE_KEYS as readonly string[]).includes(actionId))
    // 使用字节序而不是系统 locale，跨语言/跨机器解析 manifest 时行顺序必须一致。
    .sort()
  return [...builtin, ...custom]
}

export interface PetAtlasBehavior {
  label?: string
  actions: PetActionId[]
}

export type PetAtlasBehaviorMap = Record<string, PetAtlasBehavior>

export const DEFAULT_PET_ATLAS_BEHAVIORS: Record<PetBehaviorKey, PetAtlasBehavior> = {
  feed: { actions: ['eat', 'munch'] },
  idle: { actions: ['idle'] },
  walk: { actions: ['walk'] },
  sleep: { actions: ['sleep'] },
  bathe: { actions: ['bathe'] },
  soak: { actions: ['soak'] },
  swim: { actions: ['swim'] },
  zen: { actions: ['zen'] },
  play: { actions: ['play'] },
  drag: { actions: ['held'] },
  beg: { actions: ['beg'] },
  'report-time': { actions: ['report-time'] }
}

export const PET_ATLAS_VERSION = 1
export const PET_ATLAS_IMAGE_NAME = 'atlas.png'
export const PET_ATLAS_ALTERNATE_IMAGE_NAME = 'atlas.next.png'
export type PetAtlasImageName = typeof PET_ATLAS_IMAGE_NAME | typeof PET_ATLAS_ALTERNATE_IMAGE_NAME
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
  label?: string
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
  animations: Partial<Record<PetActionId, PetAtlasAnimation>> & {
    idle: PetAtlasAnimation
  }
  /** Optional for backward compatibility; runtime merges it with defaults. */
  behaviors?: PetAtlasBehaviorMap
}

export type PetAtlasSourceFrame =
  | {
      kind: 'file'
      path: string
      durationMs?: number
    }
  | {
      kind: 'atlas'
      pose: PetActionId
      frameIndex: number
      durationMs?: number
    }

export interface PetAtlasPackAnimation {
  loop: boolean
  label?: string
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
  animations: Partial<Record<PetActionId, PetAtlasPackAnimation>>
  behaviors?: PetAtlasBehaviorMap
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

export function parsePetAtlasBehaviorMap(value: unknown): PetAtlasBehaviorMap {
  const record = requireRecord(value, 'behaviors')
  const ids = Object.keys(record)
  if (ids.length > PET_ATLAS_MAX_BEHAVIORS) {
    throw new Error(`Pet atlas behaviors must contain at most ${PET_ATLAS_MAX_BEHAVIORS} entries.`)
  }
  const behaviors: PetAtlasBehaviorMap = {}
  for (const id of ids) {
    if (
      !id.trim() ||
      id.length > PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH ||
      !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)
    ) {
      throw new Error(
        `Pet atlas behavior id must start with a letter and contain only letters, numbers, _ or - (max ${PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH}).`
      )
    }
    const behavior = requireRecord(record[id], `behaviors.${id}`)
    const label = behavior.label
    if (
      label !== undefined &&
      (typeof label !== 'string' || label.trim().length > PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH)
    ) {
      throw new Error(
        `behaviors.${id}.label must be a string up to ${PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH} characters.`
      )
    }
    if (!Array.isArray(behavior.actions) || behavior.actions.length < 1) {
      throw new Error(`behaviors.${id}.actions must contain at least one action.`)
    }
    if (behavior.actions.length > PET_ATLAS_MAX_ACTIONS) {
      throw new Error(`behaviors.${id}.actions contains too many actions.`)
    }
    const actions: PetActionId[] = []
    for (const action of behavior.actions) {
      if (typeof action !== 'string' || !isValidPetActionId(action)) {
        throw new Error(`Invalid pet atlas action ID in behaviors.${id}: ${String(action)}`)
      }
      if (actions.includes(action)) {
        throw new Error(`behaviors.${id}.actions contains duplicate action: ${String(action)}`)
      }
      actions.push(action)
    }
    const trimmedLabel = typeof label === 'string' ? label.trim() : ''
    behaviors[id] = {
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      actions
    }
  }
  return behaviors
}

export function getDefaultPetAtlasBehaviors(): PetAtlasBehaviorMap {
  return Object.fromEntries(
    Object.entries(DEFAULT_PET_ATLAS_BEHAVIORS).map(([id, behavior]) => [
      id,
      { ...behavior, actions: [...behavior.actions] }
    ])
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
  if (atlasImage !== PET_ATLAS_IMAGE_NAME && atlasImage !== PET_ATLAS_ALTERNATE_IMAGE_NAME) {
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
  const atlasWidth = requireInteger(atlasRecord.width, 'atlas.width', 1, PET_ATLAS_MAX_TEXTURE_SIZE)
  const atlasHeight = requireInteger(
    atlasRecord.height,
    'atlas.height',
    1,
    PET_ATLAS_MAX_TEXTURE_SIZE
  )

  const animationRecord = requireRecord(root.animations, 'animations')
  const actionKeys = Object.keys(animationRecord)
  if (actionKeys.length > PET_ATLAS_MAX_ACTIONS) {
    throw new Error(`Pet atlas animations must contain at most ${PET_ATLAS_MAX_ACTIONS} actions.`)
  }
  for (const actionId of actionKeys) {
    if (!isValidPetActionId(actionId)) {
      throw new Error(
        `Pet atlas action ID must start with a letter and contain only letters, numbers, _ or - (max ${PET_ATLAS_MAX_ACTION_ID_LENGTH}): ${actionId}`
      )
    }
  }
  const animations: Partial<Record<PetActionId, PetAtlasAnimation>> = {}
  const occupiedFrames: Array<{ pose: PetActionId; frame: PetAtlasFrame }> = []
  let previousActionRowBottom = -1

  for (const pose of getPetAtlasActionKeys(animationRecord)) {
    const rawAnimation = animationRecord[pose]
    if (rawAnimation === undefined) continue
    const animation = requireRecord(rawAnimation, `animations.${pose}`)
    if (!Array.isArray(animation.frames)) {
      throw new Error(`animations.${pose}.frames must be an array.`)
    }
    if (animation.frames.length < 1 || animation.frames.length > PET_ATLAS_MAX_FRAMES_PER_ACTION) {
      throw new Error(
        `animations.${pose} must contain 1-${PET_ATLAS_MAX_FRAMES_PER_ACTION} frames.`
      )
    }
    if (typeof animation.loop !== 'boolean') {
      throw new Error(`animations.${pose}.loop must be a boolean.`)
    }
    const label = animation.label
    if (
      label !== undefined &&
      (typeof label !== 'string' || label.trim().length > PET_ATLAS_MAX_ACTION_LABEL_LENGTH)
    ) {
      throw new Error(
        `animations.${pose}.label must be a string up to ${PET_ATLAS_MAX_ACTION_LABEL_LENGTH} characters.`
      )
    }
    const trimmedLabel = typeof label === 'string' ? label.trim() : ''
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
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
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

  const behaviors =
    root.behaviors === undefined ? undefined : parsePetAtlasBehaviorMap(root.behaviors)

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
    animations: animations as PetAtlasDocument['animations'],
    ...(behaviors ? { behaviors } : {})
  }
}
