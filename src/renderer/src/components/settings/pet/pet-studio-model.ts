import type { ResolvedPetAtlas } from '@renderer/lib/pet/pet-atlas-runtime'
import type { PetSkin } from '@renderer/stores/pet-skin-store'
import {
  getDefaultPetAtlasBehaviors,
  getPetAtlasActionKeys,
  isBuiltinPetAction,
  PET_ATLAS_MAX_ACTION_ID_LENGTH,
  isValidPetActionId,
  PET_ATLAS_MAX_ACTION_LABEL_LENGTH,
  PET_ATLAS_MAX_ACTIONS,
  PET_ATLAS_MAX_BEHAVIORS,
  PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH,
  PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH,
  PET_ATLAS_DEFAULT_FRAME_DURATION_MS,
  PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH,
  PET_ATLAS_MAX_FRAMES_PER_ACTION,
  type PetAtlasBounds,
  type PetAtlasBehavior,
  type PetAtlasBehaviorMap,
  type PetAtlasPackAnimation,
  type PetAtlasSourceFrame,
  type PetActionId
} from '../../../../../shared/pet-atlas'

export interface PetStudioFrameGeometry {
  width: number
  height: number
  subjectBounds: PetAtlasBounds
}

export type PetStudioFrameSource =
  | {
      kind: 'atlas'
      pose: PetActionId
      frameIndex: number
    }
  | {
      kind: 'file'
      path: string
      dataUrl: string
    }

export interface PetStudioFrame {
  id: string
  source: PetStudioFrameSource
  durationMs: number
  geometry: PetStudioFrameGeometry
}

export interface PetStudioAnimation {
  loop: boolean
  label?: string
  description?: string
  frames: PetStudioFrame[]
}

export interface PetStudioProjectSource {
  kind: 'new' | 'default' | 'skin'
  skinId?: string
  skinPath?: string
  atlasPath?: string
  canUpdate: boolean
  atlas: ResolvedPetAtlas | null
}

export interface PetStudioProject {
  source: PetStudioProjectSource
  name: string
  subject: string
  modelId: string
  createdAt?: number
  animations: Partial<Record<PetActionId, PetStudioAnimation>>
  /** 行为是皮肤工程的一部分；旧 manifest 缺失时由默认映射补齐。 */
  behaviors: PetAtlasBehaviorMap
}

export type PetStudioProjectAction =
  | { type: 'load'; project: PetStudioProject }
  | { type: 'set-name'; name: string }
  | { type: 'set-subject'; subject: string }
  | { type: 'set-model'; modelId: string }
  | { type: 'set-behavior-label'; behaviorId: string; label: string }
  | { type: 'set-behavior-actions'; behaviorId: string; actions: PetActionId[] }
  | { type: 'add-behavior'; behaviorId: string; behavior: PetAtlasBehavior }
  | { type: 'delete-behavior'; behaviorId: string }
  | { type: 'set-animation'; pose: PetActionId; animation: PetStudioAnimation }
  | { type: 'add-action'; actionId: PetActionId; animation: PetStudioAnimation }
  | { type: 'set-animation-label'; pose: PetActionId; label: string }
  | { type: 'set-animation-description'; pose: PetActionId; description: string }
  | { type: 'append-frame'; pose: PetActionId; frame: PetStudioFrame; afterId?: string }
  | { type: 'append-frames'; pose: PetActionId; frames: PetStudioFrame[]; afterId?: string }
  | { type: 'replace-frame'; pose: PetActionId; frameId: string; frame: PetStudioFrame }
  | { type: 'replace-animation-frames'; pose: PetActionId; frames: PetStudioFrame[] }
  | { type: 'delete-frame'; pose: PetActionId; frameId: string }
  | { type: 'move-frame'; pose: PetActionId; frameId: string; direction: -1 | 1 }
  | { type: 'set-duration'; pose: PetActionId; frameId: string; durationMs: number }
  | { type: 'delete-action'; actionId: PetActionId }

export function createBlankPetStudioProject(): PetStudioProject {
  return {
    source: { kind: 'new', canUpdate: false, atlas: null },
    name: '',
    subject: '',
    modelId: '',
    animations: {},
    behaviors: getDefaultPetAtlasBehaviors()
  }
}

export function createPetStudioActionId(name: string, existingIds: Iterable<string>): string {
  const existing = new Set(existingIds)
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const base = `action-${slug || 'custom'}`.slice(0, PET_ATLAS_MAX_ACTION_ID_LENGTH)
  let candidate = base
  let suffix = 2
  while (existing.has(candidate)) {
    const suffixText = `-${suffix}`
    candidate = `${base.slice(0, PET_ATLAS_MAX_ACTION_ID_LENGTH - suffixText.length)}${suffixText}`
    suffix += 1
  }
  return candidate
}

function cloneBehavior(behavior: PetAtlasBehavior): PetAtlasBehavior {
  return {
    ...(behavior.label?.trim() ? { label: behavior.label.trim() } : {}),
    actions: [...behavior.actions]
  }
}

/**
 * 默认行为是兼容层：manifest 只保存覆盖项或自定义项，工坊内始终展示完整可编辑映射。
 * 深拷贝 actions，避免 reducer 修改工程时反向污染运行时 manifest 的数组引用。
 */
function mergePetStudioBehaviors(overrides?: PetAtlasBehaviorMap): PetAtlasBehaviorMap {
  const defaults = getDefaultPetAtlasBehaviors()
  if (!overrides) return defaults
  const behaviors: PetAtlasBehaviorMap = {}
  for (const [behaviorId, behavior] of Object.entries(defaults)) {
    behaviors[behaviorId] = cloneBehavior(behavior)
  }
  for (const [behaviorId, behavior] of Object.entries(overrides)) {
    behaviors[behaviorId] = cloneBehavior(behavior)
  }
  return behaviors
}

export function createImportedPetStudioProject(
  atlas: ResolvedPetAtlas,
  skin?: PetSkin
): PetStudioProject {
  const animations: Partial<Record<PetActionId, PetStudioAnimation>> = {}
  for (const pose of getPetAtlasActionKeys(atlas.manifest.animations)) {
    const animation = atlas.manifest.animations[pose]
    if (!animation) continue
    animations[pose] = {
      loop: animation.loop,
      ...(animation.label ? { label: animation.label } : {}),
      ...(animation.description ? { description: animation.description } : {}),
      frames: animation.frames.map((frame, frameIndex) => ({
        id: `${atlas.key}:${pose}:${frameIndex}`,
        source: { kind: 'atlas', pose, frameIndex },
        durationMs: frame.durationMs,
        geometry: {
          width: frame.width,
          height: frame.height,
          subjectBounds: { ...frame.subjectBounds }
        }
      }))
    }
  }

  return {
    source: skin
      ? {
          kind: 'skin',
          skinId: skin.id,
          skinPath: skin.path,
          atlasPath: skin.atlasPath,
          canUpdate: skin.manifest.builtin !== true,
          atlas
        }
      : { kind: 'default', canUpdate: false, atlas },
    name: atlas.manifest.name,
    subject: atlas.manifest.subject ?? '',
    modelId: atlas.manifest.modelId ?? '',
    createdAt: atlas.manifest.createdAt,
    animations,
    behaviors: mergePetStudioBehaviors(atlas.manifest.behaviors)
  }
}

function updateAnimation(
  project: PetStudioProject,
  pose: PetActionId,
  transform: (animation: PetStudioAnimation | undefined) => PetStudioAnimation | undefined
): PetStudioProject {
  const animations = { ...project.animations }
  const next = transform(animations[pose])
  if (next) animations[pose] = next
  else delete animations[pose]
  return { ...project, animations }
}

function updateBehavior(
  project: PetStudioProject,
  behaviorId: string,
  transform: (behavior: PetAtlasBehavior) => PetAtlasBehavior | undefined
): PetStudioProject {
  const current = project.behaviors[behaviorId]
  if (!current) return project
  const next = transform(current)
  const behaviors = { ...project.behaviors }
  if (next) behaviors[behaviorId] = cloneBehavior(next)
  else delete behaviors[behaviorId]
  return { ...project, behaviors }
}

function isValidBehaviorActions(actions: PetActionId[]): boolean {
  if (actions.length < 1 || actions.length > PET_ATLAS_MAX_ACTIONS) return false
  const unique = new Set(actions)
  return unique.size === actions.length && actions.every(isValidPetActionId)
}

function isValidBehaviorId(behaviorId: string): boolean {
  return (
    behaviorId.length > 0 &&
    behaviorId.length <= PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH &&
    /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(behaviorId)
  )
}

/**
 * 编辑约束全部收口到 reducer，异步生成、按钮和快捷操作无法绕过帧数及 idle 不变量。
 */
export function petStudioProjectReducer(
  project: PetStudioProject,
  action: PetStudioProjectAction
): PetStudioProject {
  switch (action.type) {
    case 'load':
      return action.project
    case 'set-name':
      return { ...project, name: action.name }
    case 'set-subject':
      return { ...project, subject: action.subject }
    case 'set-model':
      return { ...project, modelId: action.modelId }
    case 'set-behavior-label': {
      if (action.label.length > PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH) return project
      const label = action.label.trim()
      return updateBehavior(project, action.behaviorId, (behavior) =>
        label ? { ...behavior, label } : { actions: [...behavior.actions] }
      )
    }
    case 'set-behavior-actions':
      if (!isValidBehaviorActions(action.actions)) return project
      return updateBehavior(project, action.behaviorId, (behavior) => ({
        ...behavior,
        actions: [...action.actions]
      }))
    case 'add-behavior': {
      const behaviorId = action.behaviorId.trim()
      if (
        !isValidBehaviorId(behaviorId) ||
        project.behaviors[behaviorId] ||
        Object.keys(project.behaviors).length >= PET_ATLAS_MAX_BEHAVIORS ||
        !isValidBehaviorActions(action.behavior.actions)
      ) {
        return project
      }
      const label = action.behavior.label?.trim() ?? ''
      if (label.length > PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH) return project
      return {
        ...project,
        behaviors: {
          ...project.behaviors,
          [behaviorId]: {
            ...(label ? { label } : {}),
            actions: [...action.behavior.actions]
          }
        }
      }
    }
    case 'delete-behavior':
      // 内置行为由运行时兼容层兜底，工坊不允许删除它们，只能调整动作集；否则保存后会悄悄恢复。
      if (Object.prototype.hasOwnProperty.call(getDefaultPetAtlasBehaviors(), action.behaviorId)) {
        return project
      }
      if (!project.behaviors[action.behaviorId]) return project
      return updateBehavior(project, action.behaviorId, () => undefined)
    case 'set-animation':
      if (
        !isValidPetActionId(action.pose) ||
        action.animation.frames.length < 1 ||
        action.animation.frames.length > PET_ATLAS_MAX_FRAMES_PER_ACTION ||
        (action.animation.label?.trim().length ?? 0) > PET_ATLAS_MAX_ACTION_LABEL_LENGTH ||
        (action.animation.description?.length ?? 0) > PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH
      ) {
        return project
      }
      return updateAnimation(project, action.pose, () => action.animation)
    case 'add-action':
      if (
        !isValidPetActionId(action.actionId) ||
        isBuiltinPetAction(action.actionId) ||
        project.animations[action.actionId] ||
        Object.keys(project.animations).length >= PET_ATLAS_MAX_ACTIONS ||
        action.animation.frames.length < 1 ||
        action.animation.frames.length > PET_ATLAS_MAX_FRAMES_PER_ACTION ||
        (action.animation.label?.trim().length ?? 0) > PET_ATLAS_MAX_ACTION_LABEL_LENGTH ||
        (action.animation.description?.length ?? 0) > PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH
      ) {
        return project
      }
      return {
        ...project,
        animations: { ...project.animations, [action.actionId]: action.animation }
      }
    case 'set-animation-label': {
      if (action.label.length > PET_ATLAS_MAX_ACTION_LABEL_LENGTH) return project
      const label = action.label.trim()
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation) return animation
        return label
          ? { ...animation, label }
          : {
              loop: animation.loop,
              ...(animation.description ? { description: animation.description } : {}),
              frames: animation.frames
            }
      })
    }
    case 'set-animation-description': {
      if (action.description.length > PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH) return project
      const description = action.description.trim()
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation && !description) return undefined
        const current = animation ?? { loop: true, frames: [] }
        return description
          ? { ...current, description }
          : {
              loop: current.loop,
              ...(current.label ? { label: current.label } : {}),
              frames: current.frames
            }
      })
    }
    case 'append-frame':
      return updateAnimation(project, action.pose, (animation) => {
        const current = animation ?? { loop: true, frames: [] }
        if (current.frames.length >= PET_ATLAS_MAX_FRAMES_PER_ACTION) return current
        const frames = [...current.frames]
        const selectedIndex = action.afterId
          ? frames.findIndex((frame) => frame.id === action.afterId)
          : -1
        frames.splice(selectedIndex >= 0 ? selectedIndex + 1 : frames.length, 0, action.frame)
        return { ...current, frames }
      })
    case 'append-frames':
      return updateAnimation(project, action.pose, (animation) => {
        const current = animation ?? { loop: true, frames: [] }
        if (
          action.frames.length < 1 ||
          current.frames.length + action.frames.length > PET_ATLAS_MAX_FRAMES_PER_ACTION
        ) {
          return current
        }
        const existingIds = new Set(current.frames.map((frame) => frame.id))
        if (action.frames.some((frame) => existingIds.has(frame.id))) return current
        const frames = [...current.frames]
        const selectedIndex = action.afterId
          ? frames.findIndex((frame) => frame.id === action.afterId)
          : -1
        frames.splice(selectedIndex >= 0 ? selectedIndex + 1 : frames.length, 0, ...action.frames)
        return { ...current, frames }
      })
    case 'replace-frame':
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation) return animation
        const index = animation.frames.findIndex((frame) => frame.id === action.frameId)
        if (index < 0) return animation
        const frames = [...animation.frames]
        // 替换保持稳定 id 与原时长，避免异步队列和当前选中项在一次生成后失效。
        frames[index] = {
          ...action.frame,
          id: frames[index].id,
          durationMs: frames[index].durationMs
        }
        return { ...animation, frames }
      })
    case 'replace-animation-frames':
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation || action.frames.length !== animation.frames.length) return animation
        // 整组替换必须保留时间轴 id 与用户设置的停留时长，避免生成完成后选中项和节奏被重置。
        const frames = action.frames.map((frame, index) => ({
          ...frame,
          id: animation.frames[index].id,
          durationMs: animation.frames[index].durationMs
        }))
        return { ...animation, frames }
      })
    case 'delete-frame':
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation) return animation
        if (action.pose === 'idle' && animation.frames.length === 1) return animation
        const frames = animation.frames.filter((frame) => frame.id !== action.frameId)
        return frames.length > 0 ? { ...animation, frames } : undefined
      })
    case 'delete-action': {
      if (isBuiltinPetAction(action.actionId) || action.actionId === 'idle') return project
      if (!project.animations[action.actionId]) return project
      if (
        Object.values(project.behaviors).some((behavior) =>
          behavior.actions.includes(action.actionId)
        )
      ) {
        return project
      }
      const animations = { ...project.animations }
      delete animations[action.actionId]
      return { ...project, animations }
    }
    case 'move-frame':
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation) return animation
        const from = animation.frames.findIndex((frame) => frame.id === action.frameId)
        const to = from + action.direction
        if (from < 0 || to < 0 || to >= animation.frames.length) return animation
        const frames = [...animation.frames]
        ;[frames[from], frames[to]] = [frames[to], frames[from]]
        return { ...animation, frames }
      })
    case 'set-duration':
      return updateAnimation(project, action.pose, (animation) => {
        if (!animation || !Number.isInteger(action.durationMs)) return animation
        const durationMs = Math.min(60_000, Math.max(16, action.durationMs))
        return {
          ...animation,
          frames: animation.frames.map((frame) =>
            frame.id === action.frameId ? { ...frame, durationMs } : frame
          )
        }
      })
    default:
      return project
  }
}

export function createGeneratedStudioFrame(args: {
  id: string
  path: string
  dataUrl: string
  geometry: PetStudioFrameGeometry
  durationMs?: number
}): PetStudioFrame {
  return {
    id: args.id,
    source: { kind: 'file', path: args.path, dataUrl: args.dataUrl },
    durationMs: args.durationMs ?? PET_ATLAS_DEFAULT_FRAME_DURATION_MS,
    geometry: args.geometry
  }
}

export function toPetAtlasPackAnimations(
  project: PetStudioProject
): Partial<Record<PetActionId, PetAtlasPackAnimation>> {
  const animations: Partial<Record<PetActionId, PetAtlasPackAnimation>> = {}
  for (const pose of getPetAtlasActionKeys(project.animations)) {
    const animation = project.animations[pose]
    if (!animation?.frames.length) continue
    animations[pose] = {
      loop: animation.loop,
      ...(animation.label?.trim() ? { label: animation.label.trim() } : {}),
      ...(animation.description?.trim() ? { description: animation.description.trim() } : {}),
      frames: animation.frames.map((frame): PetAtlasSourceFrame =>
        frame.source.kind === 'file'
          ? {
              kind: 'file',
              path: frame.source.path,
              durationMs: frame.durationMs
            }
          : {
              kind: 'atlas',
              pose: frame.source.pose,
              frameIndex: frame.source.frameIndex,
              durationMs: frame.durationMs
            }
      )
    }
  }
  return animations
}

/** 将工程行为转换为可序列化的 manifest 数据，返回深拷贝以隔离 reducer 草稿。 */
export function toPetAtlasPackBehaviors(project: PetStudioProject): PetAtlasBehaviorMap {
  const behaviors: PetAtlasBehaviorMap = {}
  for (const [behaviorId, behavior] of Object.entries(project.behaviors)) {
    if (!isValidBehaviorId(behaviorId) || !isValidBehaviorActions(behavior.actions)) continue
    const label = behavior.label?.trim() ?? ''
    if (label.length > PET_ATLAS_MAX_BEHAVIOR_LABEL_LENGTH) continue
    behaviors[behaviorId] = {
      ...(label ? { label } : {}),
      actions: [...behavior.actions]
    }
  }
  return behaviors
}

export function fingerprintPetStudioProject(project: PetStudioProject): string {
  return JSON.stringify({
    name: project.name.trim(),
    subject: project.subject.trim(),
    modelId: project.modelId,
    behaviors: Object.keys(project.behaviors)
      .sort()
      .map((behaviorId) => {
        const behavior = project.behaviors[behaviorId]
        return [behaviorId, behavior.label?.trim() ?? '', [...behavior.actions]]
      }),
    animations: getPetAtlasActionKeys(project.animations).map((pose) => {
      const animation = project.animations[pose]
      return animation
        ? [
            pose,
            animation.loop,
            animation.label?.trim() ?? '',
            animation.description?.trim() ?? '',
            animation.frames.map((frame) => [
              frame.id,
              frame.durationMs,
              frame.source.kind,
              frame.source.kind === 'file'
                ? frame.source.path
                : `${frame.source.pose}:${frame.source.frameIndex}`,
              frame.geometry
            ])
          ]
        : null
    })
  })
}
