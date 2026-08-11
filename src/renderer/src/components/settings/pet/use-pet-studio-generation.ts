import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { nanoid } from 'nanoid'
import { toast } from 'sonner'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { IPC } from '@renderer/lib/ipc/channels'
import { extractPetAtlasFrameDataUrl } from '@renderer/lib/pet/pet-atlas-runtime'
import {
  buildPetActionPhasePlan,
  buildPetPosePrompt,
  buildPetPosePromptFromReference,
  getPetChromaKeyHex,
  resolvePetChromaKeyColor,
  type PetBackgroundMode,
  type PetChromaKeyColor,
  type PetPoseKey
} from '@renderer/lib/pet/pet-pose-prompts'
import {
  buildPetActionSheetPrompt,
  buildPetStudioContinuationPrompt,
  buildPetStudioIdentityRestylePrompt,
  buildPetStudioReplacementPrompt
} from '@renderer/lib/pet/pet-studio-prompts'
import { ensureProviderAuthReady } from '@renderer/lib/auth/provider-auth'
import { streamNativeOpenAIImages } from '@renderer/lib/api/openai-images-provider'
import { useProviderStore } from '@renderer/stores/provider-store'
import {
  createGeneratedStudioFrame,
  type PetStudioFrame,
  type PetStudioFrameGeometry,
  type PetStudioProject,
  type PetStudioProjectAction
} from './pet-studio-model'
import type { PetStudioImageQuality, PetStudioReferenceImage } from './pet-studio-session-store'
import type {
  PetSpriteNormalizationResponse,
  PetSpriteNormalizationTarget
} from '../../../../../shared/pet-sprite-normalization'
import {
  isBuiltinPetAction,
  isValidPetActionId,
  PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH,
  PET_ATLAS_MAX_ACTIONS,
  PET_ATLAS_MAX_FRAMES_PER_ACTION,
  type PetActionId
} from '../../../../../shared/pet-atlas'
import {
  resolvePetActionSheetLayout,
  type PetActionSheetLayout,
  type PetActionSheetSplitResponse
} from '../../../../../shared/pet-action-sheet'
import type {
  ContentBlock,
  ImageBlock,
  ProviderConfig,
  UnifiedMessage
} from '@renderer/lib/api/types'

export type PetStudioGenerationKind = 'new' | 'append' | 'replace' | 'action' | 'create' | 'restyle'
export type PetStudioGenerationTaskMode = 'new' | 'append' | 'replace' | 'identity' | 'restyle'

interface PetStudioActionSheetRequest {
  kind: 'append' | 'action' | 'create'
  pose: PetActionId
  actionLabel?: string
  frameCount: number
  actionDescription: string
  afterId?: string
  nextFrameId?: string
  expectedFrameIds?: string[]
}

type PetStudioGenerationRetry =
  | { type: 'tasks'; tasks: PetStudioGenerationTask[] }
  | { type: 'action-sheet'; request: PetStudioActionSheetRequest }

export interface PetStudioGenerationTask {
  mode: PetStudioGenerationTaskMode
  pose: PetActionId
  frameId?: string
  afterId?: string
  previousFrameId?: string
  nextFrameId?: string
  frameNumber?: number
  finalFrameCount?: number
  sequenceIndex?: number
  sequenceTotal?: number
  actionDescription?: string
  closesLoop?: boolean
  appearanceInstruction?: string
}

export interface PetStudioAppendFramesRequest {
  pose: PetActionId
  afterId?: string
  count: number
  actionDescription: string
}

export interface PetStudioCreateActionRequest {
  actionId: PetActionId
  label: string
  description: string
  frameCount: number
}

export interface PetStudioGenerationState {
  running: boolean
  kind: PetStudioGenerationKind
  currentPose: PetActionId | null
  currentFrameId: string | null
  completed: number
  total: number
  startedAt: number
  error?: string
  retry: PetStudioGenerationRetry | null
}

interface GenerationContext {
  config: ProviderConfig
  useChromaKey: boolean
  backgroundMode: PetBackgroundMode
}

interface PoseResult {
  filePath: string
  dataUrl: string
  geometry: PetStudioFrameGeometry
}

interface PetChromaKeyResponse {
  filePath?: string
  data?: string
  error?: string
}

interface PetStudioGenerationTaskResult {
  generatedFrameId?: string
}

interface UsePetStudioGenerationArgs {
  projectRef: MutableRefObject<PetStudioProject>
  dispatchProject: (action: PetStudioProjectAction) => void
  selection: string
  quality: PetStudioImageQuality
  referenceImage: PetStudioReferenceImage | null
  selectedPose: PetActionId
  onSelectFrame: (frameId: string | null) => void
  onSelectPose: (pose: PetActionId) => void
}

interface UsePetStudioGenerationResult {
  generation: PetStudioGenerationState | null
  modelId: string
  isGptImage: boolean
  runGenerationTasks: (
    kind: PetStudioGenerationKind,
    tasks: PetStudioGenerationTask[]
  ) => Promise<void>
  runAppendFrames: (request: PetStudioAppendFramesRequest) => Promise<void>
  runCreateAction: (request: PetStudioCreateActionRequest) => Promise<void>
  runRegenerateAction: (pose: PetActionId) => Promise<void>
  retryGeneration: () => Promise<void>
  cancelGeneration: () => void
  clearGeneration: () => void
}

export function parsePetStudioModelSelection(value: string): [string, string] {
  const index = value.indexOf('::')
  return index < 0 ? [value, ''] : [value.slice(0, index), value.slice(index + 2)]
}

export function toPetStudioModelSelection(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`
}

export function parsePetStudioReference(dataUrl: string): PetStudioReferenceImage | null {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl)
  if (!match) return null
  return { mediaType: match[1], data: match[2], preview: dataUrl }
}

async function normalizeGeneratedPose(
  filePath: string | undefined,
  target?: PetStudioFrameGeometry,
  removeEdgeBleed = false
): Promise<PoseResult> {
  if (!filePath) throw new Error('Generated pet pose is missing its local PNG file.')
  const normalizationTarget: PetSpriteNormalizationTarget | null = target
    ? { width: target.width, height: target.height, subjectBounds: target.subjectBounds }
    : null
  const normalized = (await ipcClient.invoke(IPC.IMAGE_PET_SPRITE_NORMALIZE, {
    paths: [filePath],
    includeData: true,
    targets: [normalizationTarget],
    removeEdgeBleed
  })) as PetSpriteNormalizationResponse | null
  const file = normalized?.files?.[0]
  if (normalized?.error || !file?.data) {
    throw new Error(normalized?.error ?? 'Pet pose normalization did not return PNG data.')
  }
  return {
    filePath: file.path,
    dataUrl: `data:image/png;base64,${file.data}`,
    geometry: {
      width: file.outputWidth,
      height: file.outputHeight,
      subjectBounds: file.subjectBounds
    }
  }
}

async function prepareGeneratedPose(
  source: ImageBlock['source'],
  useChromaKey: boolean,
  target?: PetStudioFrameGeometry,
  removeEdgeBleed = false,
  chromaKeyColor?: PetChromaKeyColor
): Promise<PoseResult> {
  if (!useChromaKey) return normalizeGeneratedPose(source.filePath, target, removeEdgeBleed)

  // 兼容 Provider 的图片先通过色键处理，再按动作帧几何归一化，两个步骤都成功才进入工程。
  const result = (await ipcClient.invoke(IPC.IMAGE_PET_CHROMA_KEY, {
    filePath: source.filePath,
    data: source.filePath ? undefined : source.data,
    keyColor: chromaKeyColor ? getPetChromaKeyHex(chromaKeyColor) : undefined
  })) as PetChromaKeyResponse | null
  if (!result?.filePath || !result.data || result.error) {
    throw new Error(result?.error ?? 'Green-screen removal did not produce a PNG image.')
  }
  return normalizeGeneratedPose(result.filePath, target, removeEdgeBleed)
}

async function prepareGeneratedActionSheet(
  source: ImageBlock['source'],
  layout: PetActionSheetLayout,
  useChromaKey: boolean,
  target?: PetStudioFrameGeometry,
  chromaKeyColor?: PetChromaKeyColor
): Promise<PoseResult[]> {
  if (!source.filePath) {
    throw new Error('Generated pet action sheet is missing its local PNG file.')
  }
  const split = (await ipcClient.invoke(IPC.IMAGE_PET_ACTION_SHEET_SPLIT, {
    filePath: source.filePath,
    frameCount: layout.frameCount
  })) as PetActionSheetSplitResponse | null
  if (split?.error || !split?.frames || split.frames.length !== layout.frameCount) {
    throw new Error(split?.error ?? 'Pet action sheet did not return all requested frames.')
  }

  const results: PoseResult[] = []
  for (const frame of split.frames) {
    // 先分格再去背景，保证色键检测看到的是单格完整边界，而不是整张序列图的混合背景。
    results.push(
      await prepareGeneratedPose(
        {
          type: 'base64',
          mediaType: 'image/png',
          filePath: frame.filePath,
          data: frame.data
        },
        useChromaKey,
        target,
        true,
        chromaKeyColor
      )
    )
  }
  return results
}

export function usePetStudioGeneration({
  projectRef,
  dispatchProject,
  selection,
  quality,
  referenceImage,
  selectedPose,
  onSelectFrame,
  onSelectPose
}: UsePetStudioGenerationArgs): UsePetStudioGenerationResult {
  const { t } = useTranslation('pet')
  const [generation, setGeneration] = useState<PetStudioGenerationState | null>(null)
  const [, setNowTick] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const runLockRef = useRef(false)
  const [providerId, modelId] = parsePetStudioModelSelection(selection)
  const isGptImage = modelId.includes('gpt-image')

  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (!generation?.running) return
    const timer = window.setInterval(() => setNowTick((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [generation?.running])

  const buildConfig = (): ProviderConfig | null => {
    const baseConfig = useProviderStore.getState().getProviderConfigById(providerId, modelId)
    if (!baseConfig) return null
    if (!isGptImage) return baseConfig
    const body: Record<string, unknown> = { ...baseConfig.requestOverrides?.body }
    if (baseConfig.providerBuiltinId === 'openai') body.background = 'transparent'
    if (quality !== 'auto') body.quality = quality
    return { ...baseConfig, requestOverrides: { ...baseConfig.requestOverrides, body } }
  }

  const resolveContext = async (): Promise<GenerationContext | null> => {
    if (!providerId || !modelId) {
      toast.error(t('studio.selectModelFirst'))
      return null
    }
    try {
      await ensureProviderAuthReady(providerId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return null
    }
    const config = buildConfig()
    if (!config) {
      toast.error(t('studio.selectModelFirst'))
      return null
    }
    const useChromaKey = config.providerBuiltinId !== 'openai'
    return {
      config,
      useChromaKey,
      backgroundMode: useChromaKey ? 'green-screen' : 'transparent'
    }
  }

  const getFrameReference = async (
    project: PetStudioProject,
    frame: PetStudioFrame | undefined
  ): Promise<PetStudioReferenceImage | null> => {
    if (!frame) return null
    if (frame.source.kind === 'file') return parsePetStudioReference(frame.source.dataUrl)
    const atlas = project.source.atlas
    if (!atlas) return null
    const dataUrl = await extractPetAtlasFrameDataUrl(
      atlas,
      frame.source.pose,
      frame.source.frameIndex
    )
    return dataUrl ? parsePetStudioReference(dataUrl) : null
  }

  const requestImage = async (args: {
    prompt: string
    references: Array<PetStudioReferenceImage | null>
    context: GenerationContext
    signal: AbortSignal
  }): Promise<ImageBlock['source']> => {
    const references = args.references
      .filter((reference): reference is PetStudioReferenceImage => Boolean(reference))
      .filter(
        (reference, index, list) =>
          list.findIndex((candidate) => candidate.data === reference.data) === index
      )
      .slice(0, 3)
    const content: string | ContentBlock[] = references.length
      ? [
          ...references.map((reference): ContentBlock => ({
            type: 'image',
            source: {
              type: 'base64',
              mediaType: reference.mediaType,
              data: reference.data
            }
          })),
          { type: 'text', text: args.prompt }
        ]
      : args.prompt
    const messages: UnifiedMessage[] = [
      { id: nanoid(), role: 'user', content, createdAt: Date.now() }
    ]
    let result: ImageBlock['source'] | null = null
    for await (const event of streamNativeOpenAIImages({
      messages,
      config: args.context.config,
      signal: args.signal
    })) {
      if (event.type === 'image_generated' && event.imageBlock?.source) {
        result = event.imageBlock.source
      } else if (event.type === 'image_error') {
        throw new Error(event.imageError?.message ?? t('studio.unknownError'))
      }
    }
    if (!result) throw new Error(t('studio.emptyResult'))
    return result
  }

  const requestFrame = async (args: {
    prompt: string
    references: Array<PetStudioReferenceImage | null>
    target?: PetStudioFrameGeometry
    chromaKeyColor?: PetChromaKeyColor
    context: GenerationContext
    signal: AbortSignal
  }): Promise<PoseResult> => {
    const source = await requestImage(args)
    return prepareGeneratedPose(
      source,
      args.context.useChromaKey,
      args.target,
      false,
      args.chromaKeyColor
    )
  }

  const executeTask = async (
    task: PetStudioGenerationTask,
    context: GenerationContext,
    signal: AbortSignal
  ): Promise<PetStudioGenerationTaskResult> => {
    const project = projectRef.current
    const animation = project.animations[task.pose]
    const frameIndex = task.frameId
      ? (animation?.frames.findIndex((frame) => frame.id === task.frameId) ?? -1)
      : -1
    const targetFrame = frameIndex >= 0 ? animation?.frames[frameIndex] : undefined
    const idleFrame = project.animations.idle?.frames[0]
    const afterFrame = task.afterId
      ? animation?.frames.find((frame) => frame.id === task.afterId)
      : animation?.frames.at(-1)
    const previousFrame = task.previousFrameId
      ? Object.values(project.animations)
          .flatMap((entry) => entry?.frames ?? [])
          .find((frame) => frame.id === task.previousFrameId)
      : frameIndex > 0
        ? animation?.frames[frameIndex - 1]
        : animation?.frames[frameIndex + 1]
    const nextFrame = task.nextFrameId
      ? animation?.frames.find((frame) => frame.id === task.nextFrameId)
      : undefined

    if (task.frameId && !targetFrame) {
      throw new Error(`Pet Studio frame no longer exists: ${task.frameId}`)
    }
    if (task.mode === 'append') {
      if ((animation?.frames.length ?? 0) >= PET_ATLAS_MAX_FRAMES_PER_ACTION) {
        throw new Error(`Pet Studio ${task.pose} action already reached its frame limit.`)
      }
      if (task.afterId && !afterFrame) {
        throw new Error(`Pet Studio append anchor no longer exists: ${task.afterId}`)
      }
      if (task.nextFrameId && !nextFrame) {
        throw new Error(`Pet Studio append boundary no longer exists: ${task.nextFrameId}`)
      }
    }

    const identityReference = await getFrameReference(project, idleFrame)
    const targetReference = await getFrameReference(project, targetFrame ?? afterFrame)
    const previousReference = await getFrameReference(project, previousFrame)
    const nextReference = await getFrameReference(project, nextFrame)
    const actionLabel = animation?.label?.trim() || task.pose
    const chromaKeyColor = context.useChromaKey
      ? resolvePetChromaKeyColor(
          [
            project.subject,
            task.pose,
            actionLabel,
            task.actionDescription,
            task.appearanceInstruction
          ]
            .filter(Boolean)
            .join(' ')
        )
      : undefined
    // 缺失动作的首帧可能包含浴缸、床铺等更宽场景，不能套用 idle 画布把主体整体缩小。
    // 只有替换现有帧或在已有动作后续帧时，才继承该动作的真实几何基线。
    const targetGeometry = targetFrame?.geometry ?? afterFrame?.geometry ?? nextFrame?.geometry
    const totalFrames = animation?.frames.length ?? 0
    let prompt: string
    let references: Array<PetStudioReferenceImage | null>

    if (task.mode === 'new') {
      references = referenceImage
        ? [referenceImage]
        : task.pose === 'idle'
          ? []
          : [identityReference]
      prompt = references.some(Boolean)
        ? buildPetPosePromptFromReference(
            task.pose as PetPoseKey,
            project.subject,
            context.backgroundMode,
            chromaKeyColor
          )
        : buildPetPosePrompt(
            task.pose as PetPoseKey,
            project.subject,
            context.backgroundMode,
            chromaKeyColor
          )
    } else if (task.mode === 'append') {
      const continuityReference = previousReference ?? targetReference
      references = [identityReference, continuityReference, nextReference]
      prompt = buildPetStudioContinuationPrompt({
        pose: task.pose,
        actionLabel,
        subject: project.subject,
        frameNumber: task.frameNumber ?? totalFrames + 1,
        totalFrames: task.finalFrameCount ?? totalFrames + 1,
        sequenceIndex: task.sequenceIndex ?? 1,
        sequenceTotal: task.sequenceTotal ?? 1,
        actionDescription: task.actionDescription ?? animation?.description,
        hasPreviousFrame: Boolean(previousFrame ?? afterFrame),
        hasNextFrame: Boolean(nextFrame),
        closesLoop: task.closesLoop === true,
        backgroundMode: context.backgroundMode,
        chromaKeyColor,
        geometry: targetGeometry
      })
    } else if (task.mode === 'identity') {
      references = [targetReference]
      prompt = buildPetStudioIdentityRestylePrompt({
        subject: project.subject,
        appearanceInstruction: task.appearanceInstruction ?? '',
        backgroundMode: context.backgroundMode,
        chromaKeyColor,
        geometry: targetFrame!.geometry
      })
    } else {
      references = [identityReference, targetReference, previousReference]
      prompt = buildPetStudioReplacementPrompt({
        pose: task.pose,
        actionLabel,
        subject: project.subject,
        frameNumber: frameIndex + 1,
        totalFrames,
        actionDescription: task.actionDescription ?? animation?.description,
        backgroundMode: context.backgroundMode,
        chromaKeyColor,
        geometry: targetFrame!.geometry,
        appearanceInstruction:
          task.mode === 'restyle' ? (task.appearanceInstruction ?? '') : undefined
      })
    }

    const result = await requestFrame({
      prompt,
      references,
      target: targetGeometry,
      chromaKeyColor,
      context,
      signal
    })
    // Provider 可能在收到 abort 后仍吐出最后一个事件；取消后的结果绝不能再回写已切换的工程。
    if (signal.aborted) throw new DOMException('Pet Studio generation was cancelled.', 'AbortError')
    const generatedFrame = createGeneratedStudioFrame({
      id: nanoid(),
      path: result.filePath,
      dataUrl: result.dataUrl,
      geometry: result.geometry,
      durationMs: targetFrame?.durationMs ?? afterFrame?.durationMs
    })

    if (task.mode === 'new') {
      dispatchProject({
        type: 'set-animation',
        pose: task.pose,
        animation: {
          loop: animation?.loop ?? true,
          ...(animation?.description ? { description: animation.description } : {}),
          frames: [generatedFrame]
        }
      })
      if (selectedPose === task.pose) onSelectFrame(generatedFrame.id)
    } else if (task.mode === 'append') {
      dispatchProject({
        type: 'append-frame',
        pose: task.pose,
        frame: generatedFrame,
        afterId: task.afterId
      })
      onSelectFrame(generatedFrame.id)
    } else {
      dispatchProject({
        type: 'replace-frame',
        pose: task.pose,
        frameId: task.frameId!,
        frame: generatedFrame
      })
    }
    return task.mode === 'append' ? { generatedFrameId: generatedFrame.id } : {}
  }

  const runGenerationTasks = async (
    kind: PetStudioGenerationKind,
    tasks: PetStudioGenerationTask[]
  ): Promise<void> => {
    if (runLockRef.current || tasks.length === 0) return
    const workingTasks = tasks.map((task) => ({ ...task }))

    // React 状态要等下一次渲染才可见，不能拿 generation 当付费请求的并发锁。
    // 在任何 await 前同步抢锁，并提前挂载 AbortController，页面卸载或认证期间取消都能截断任务。
    runLockRef.current = true
    const controller = new AbortController()
    abortRef.current = controller
    setGeneration({
      running: true,
      kind,
      currentPose: workingTasks[0].pose,
      currentFrameId: workingTasks[0].frameId ?? null,
      completed: 0,
      total: workingTasks.length,
      startedAt: Date.now(),
      retry: null
    })
    try {
      const context = await resolveContext()
      if (!context) {
        setGeneration(null)
        return
      }
      if (controller.signal.aborted) {
        setGeneration((state) =>
          state
            ? {
                ...state,
                running: false,
                currentPose: null,
                currentFrameId: null,
                retry: { type: 'tasks', tasks: workingTasks }
              }
            : state
        )
        return
      }

      dispatchProject({ type: 'set-model', modelId })

      for (let index = 0; index < workingTasks.length; index += 1) {
        const task = workingTasks[index]
        if (controller.signal.aborted) {
          setGeneration((state) =>
            state
              ? {
                  ...state,
                  running: false,
                  currentPose: null,
                  currentFrameId: null,
                  retry: { type: 'tasks', tasks: workingTasks.slice(index) }
                }
              : state
          )
          break
        }
        setGeneration((state) =>
          state ? { ...state, currentPose: task.pose, currentFrameId: task.frameId ?? null } : state
        )
        try {
          const result = await executeTask(task, context, controller.signal)
          const nextTask = workingTasks[index + 1]
          if (
            task.mode === 'append' &&
            result.generatedFrameId &&
            nextTask?.mode === 'append' &&
            nextTask.pose === task.pose
          ) {
            // 下一张必须承接刚生成的帧；同时改写 retry 队列，失败续跑才不会回到旧锚点。
            workingTasks[index + 1] = {
              ...nextTask,
              afterId: result.generatedFrameId,
              previousFrameId: result.generatedFrameId
            }
          }
          setGeneration((state) => (state ? { ...state, completed: index + 1 } : state))
        } catch (error) {
          const cancelled = controller.signal.aborted
          setGeneration((state) =>
            state
              ? {
                  ...state,
                  running: false,
                  currentPose: null,
                  currentFrameId: null,
                  error: cancelled
                    ? undefined
                    : error instanceof Error
                      ? error.message
                      : String(error),
                  retry: { type: 'tasks', tasks: workingTasks.slice(index) }
                }
              : state
          )
          break
        }

        if (index === workingTasks.length - 1) {
          setGeneration((state) =>
            state
              ? {
                  ...state,
                  running: false,
                  currentPose: null,
                  currentFrameId: null,
                  retry: null
                }
              : state
          )
        }
      }
    } catch (error) {
      const cancelled = controller.signal.aborted
      setGeneration((state) =>
        state
          ? {
              ...state,
              running: false,
              currentPose: null,
              currentFrameId: null,
              error: cancelled ? undefined : error instanceof Error ? error.message : String(error),
              retry: { type: 'tasks', tasks: workingTasks.slice(state.completed) }
            }
          : state
      )
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      runLockRef.current = false
    }
  }

  const runActionSheetGeneration = async (request: PetStudioActionSheetRequest): Promise<void> => {
    if (runLockRef.current) return
    let layout: PetActionSheetLayout
    try {
      layout = resolvePetActionSheetLayout(request.frameCount)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return
    }

    const initialProject = projectRef.current
    const initialAnimation = initialProject.animations[request.pose]
    const initialFrames = initialAnimation?.frames ?? []
    if (request.kind === 'create') {
      if (initialProject.animations[request.pose]) {
        toast.error('This custom action already exists.')
        return
      }
      if (Object.keys(initialProject.animations).length >= PET_ATLAS_MAX_ACTIONS) {
        toast.error(
          t('studio.editor.actionLimitReached', {
            defaultValue: 'The pet has reached the maximum number of actions.'
          })
        )
        return
      }
      if (!initialProject.animations.idle?.frames.length) {
        toast.error(t('studio.idleRequired'))
        return
      }
    } else if (request.kind === 'action') {
      const expected = request.expectedFrameIds ?? []
      if (
        expected.length !== initialFrames.length ||
        expected.some((frameId, index) => initialFrames[index]?.id !== frameId)
      ) {
        toast.error('Pet action changed before sequence regeneration could start.')
        return
      }
    } else if (
      initialFrames.length + layout.frameCount > PET_ATLAS_MAX_FRAMES_PER_ACTION ||
      (request.afterId && !initialFrames.some((frame) => frame.id === request.afterId))
    ) {
      toast.error('Pet action insertion boundary is no longer available.')
      return
    }

    runLockRef.current = true
    const controller = new AbortController()
    abortRef.current = controller
    setGeneration({
      running: true,
      kind: request.kind,
      currentPose: request.pose,
      currentFrameId:
        request.kind === 'action' ? (initialFrames[0]?.id ?? null) : (request.afterId ?? null),
      completed: 0,
      total: 1,
      startedAt: Date.now(),
      retry: null
    })

    try {
      const context = await resolveContext()
      if (!context) {
        setGeneration(null)
        return
      }
      dispatchProject({ type: 'set-model', modelId })
      if (controller.signal.aborted) {
        setGeneration((state) =>
          state
            ? {
                ...state,
                running: false,
                currentPose: null,
                currentFrameId: null,
                retry: { type: 'action-sheet', request }
              }
            : state
        )
        return
      }

      const project = projectRef.current
      const animation = project.animations[request.pose]
      const frames = animation?.frames ?? []
      const chromaKeyColor = context.useChromaKey
        ? resolvePetChromaKeyColor(
            [project.subject, request.pose, request.actionLabel, request.actionDescription]
              .filter(Boolean)
              .join(' ')
          )
        : undefined
      const expected = request.expectedFrameIds
      if (
        request.kind === 'action' &&
        (!expected ||
          expected.length !== frames.length ||
          expected.some((frameId, index) => frames[index]?.id !== frameId))
      ) {
        throw new Error('Pet action changed while sequence regeneration was preparing.')
      }

      const afterIndex = request.afterId
        ? frames.findIndex((frame) => frame.id === request.afterId)
        : -1
      const isLoopingAction = request.kind === 'create' ? true : (animation?.loop ?? true)
      // 整组重生成没有相邻帧任务可借用，循环动作必须显式把旧末帧和旧首帧作为首尾锚点，
      // 否则模型只会生成一组“都像在走路”的姿势，预览回环时仍会跳帧。
      const actionStartFrame = request.kind === 'action' && isLoopingAction ? frames[0] : undefined
      const actionEndFrame =
        request.kind === 'action' && isLoopingAction ? frames[frames.length - 1] : undefined
      const previousFrame =
        request.kind === 'append'
          ? frames[afterIndex >= 0 ? afterIndex : frames.length - 1]
          : actionEndFrame
      const nextFrame =
        request.kind === 'append'
          ? request.nextFrameId
            ? frames.find((frame) => frame.id === request.nextFrameId)
            : undefined
          : actionStartFrame
      const idleFrame = project.animations.idle?.frames[0]
      const identityReference = await getFrameReference(project, idleFrame)
      // 新动作必须以 idle 作为唯一身份锚点，避免临时参考图把已保存宠物的外观带偏。
      const canonicalReference =
        request.kind === 'create' ? identityReference : (referenceImage ?? identityReference)
      const previousReference = await getFrameReference(project, previousFrame)
      const nextReference = await getFrameReference(project, nextFrame)
      // 同组帧采用一个锚点几何，才能在裁切后保持共同基线，不能让每格各自缩放成不同体型。
      const targetGeometry =
        request.kind === 'action'
          ? frames[0]?.geometry
          : (previousFrame?.geometry ?? nextFrame?.geometry)
      const closesLoop =
        isLoopingAction && (request.kind === 'action' || nextFrame?.id === frames[0]?.id)
      const phasePlan = buildPetActionPhasePlan({
        pose: request.pose,
        frameCount: layout.frameCount,
        loop: isLoopingAction,
        // 完整动作按标准步态周期采样；插帧必须先服从用户已有的前后边界，不能把相位模板硬塞进去。
        mode:
          request.kind === 'action' || !previousFrame
            ? 'whole-action'
            : nextFrame
              ? 'bounded-transition'
              : 'open-transition',
        hasNextBoundary: Boolean(nextFrame)
      })
      const prompt = buildPetActionSheetPrompt({
        pose: request.pose,
        actionLabel: request.actionLabel ?? animation?.label,
        subject: project.subject,
        layout,
        actionDescription: request.actionDescription,
        hasPreviousFrame: Boolean(previousFrame),
        hasNextFrame: Boolean(nextFrame),
        closesLoop,
        loop: isLoopingAction,
        phasePlan,
        backgroundMode: context.backgroundMode,
        chromaKeyColor,
        geometry: targetGeometry
      })
      const source = await requestImage({
        prompt,
        references: [canonicalReference, previousReference, nextReference],
        context,
        signal: controller.signal
      })
      const results = await prepareGeneratedActionSheet(
        source,
        layout,
        context.useChromaKey,
        targetGeometry,
        chromaKeyColor
      )
      if (controller.signal.aborted) {
        throw new DOMException('Pet Studio generation was cancelled.', 'AbortError')
      }

      const generatedFrames = results.map((result) =>
        createGeneratedStudioFrame({
          id: nanoid(),
          path: result.filePath,
          dataUrl: result.dataUrl,
          geometry: result.geometry,
          durationMs: previousFrame?.durationMs ?? nextFrame?.durationMs
        })
      )

      if (request.kind === 'create') {
        dispatchProject({
          type: 'add-action',
          actionId: request.pose,
          animation: {
            loop: true,
            label: request.actionLabel,
            ...(request.actionDescription.trim()
              ? { description: request.actionDescription.trim() }
              : {}),
            frames: generatedFrames
          }
        })
        onSelectPose(request.pose)
        onSelectFrame(generatedFrames[0]?.id ?? null)
      } else if (request.kind === 'append') {
        dispatchProject({
          type: 'append-frames',
          pose: request.pose,
          frames: generatedFrames,
          afterId: request.afterId
        })
      } else {
        dispatchProject({
          type: 'replace-animation-frames',
          pose: request.pose,
          frames: generatedFrames
        })
      }
      onSelectFrame(
        request.kind === 'action' ? (frames[0]?.id ?? null) : (generatedFrames[0]?.id ?? null)
      )
      setGeneration((state) =>
        state
          ? {
              ...state,
              running: false,
              currentPose: null,
              currentFrameId: null,
              completed: 1,
              retry: null
            }
          : state
      )
    } catch (error) {
      const cancelled = controller.signal.aborted
      setGeneration((state) =>
        state
          ? {
              ...state,
              running: false,
              currentPose: null,
              currentFrameId: null,
              error: cancelled ? undefined : error instanceof Error ? error.message : String(error),
              retry: { type: 'action-sheet', request }
            }
          : state
      )
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      runLockRef.current = false
    }
  }

  const runAppendFrames = async (request: PetStudioAppendFramesRequest): Promise<void> => {
    if (runLockRef.current) return
    const project = projectRef.current
    const animation = project.animations[request.pose]
    const frames = animation?.frames ?? []
    const availableCount = PET_ATLAS_MAX_FRAMES_PER_ACTION - frames.length
    if (!Number.isInteger(request.count) || request.count < 1 || request.count > availableCount) {
      toast.error(t('studio.editor.invalidFrameCount', { max: Math.max(0, availableCount) }))
      return
    }

    const requestedIndex = request.afterId
      ? frames.findIndex((frame) => frame.id === request.afterId)
      : -1
    if (request.afterId && requestedIndex < 0) {
      toast.error('Pet action insertion boundary is no longer available.')
      return
    }
    const insertionIndex = requestedIndex >= 0 ? requestedIndex : frames.length - 1
    const previousFrameId = frames[insertionIndex]?.id
    const followingFrame = frames[insertionIndex + 1]
    const loopBoundary =
      !followingFrame && animation?.loop !== false && frames.length > 0 ? frames[0] : undefined
    const nextFrameId = followingFrame?.id ?? loopBoundary?.id
    const finalFrameCount = frames.length + request.count
    const actionDescription = request.actionDescription.trim()

    // 两帧及以上必须让模型在同一张序列图内完成，逐次调用无法提供可靠的时序状态。
    if (request.count > 1) {
      dispatchProject({
        type: 'set-animation-description',
        pose: request.pose,
        description: actionDescription
      })
      await runActionSheetGeneration({
        kind: 'append',
        pose: request.pose,
        frameCount: request.count,
        actionDescription,
        afterId: previousFrameId,
        nextFrameId
      })
      return
    }

    const tasks = Array.from({ length: request.count }, (_, index): PetStudioGenerationTask => ({
      mode: 'append',
      pose: request.pose,
      afterId: previousFrameId,
      previousFrameId,
      nextFrameId,
      frameNumber: insertionIndex + index + 2,
      finalFrameCount,
      sequenceIndex: index + 1,
      sequenceTotal: request.count,
      actionDescription,
      closesLoop: Boolean(loopBoundary)
    }))

    // 描述属于动作工程数据；即便认证失败或用户取消，草稿仍保留本次明确编辑。
    dispatchProject({
      type: 'set-animation-description',
      pose: request.pose,
      description: actionDescription
    })
    await runGenerationTasks('append', tasks)
  }

  const runCreateAction = async (request: PetStudioCreateActionRequest): Promise<void> => {
    const label = request.label.trim()
    const description = request.description.trim()
    if (!label) {
      toast.error(t('studio.editor.actionName', { defaultValue: 'Action name' }))
      return
    }
    if (
      !isValidPetActionId(request.actionId) ||
      isBuiltinPetAction(request.actionId) ||
      !Number.isInteger(request.frameCount) ||
      request.frameCount < 1 ||
      request.frameCount > PET_ATLAS_MAX_FRAMES_PER_ACTION ||
      description.length > PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH
    ) {
      toast.error(t('studio.editor.invalidFrameCount', { max: PET_ATLAS_MAX_FRAMES_PER_ACTION }))
      return
    }
    if (!projectRef.current.animations.idle?.frames.length) {
      toast.error(t('studio.idleRequired'))
      return
    }
    if (Object.keys(projectRef.current.animations).length >= PET_ATLAS_MAX_ACTIONS) {
      toast.error(
        t('studio.editor.actionLimitReached', {
          defaultValue: 'The pet has reached the maximum number of actions.'
        })
      )
      return
    }
    await runActionSheetGeneration({
      kind: 'create',
      pose: request.actionId,
      actionLabel: label,
      actionDescription: description,
      frameCount: request.frameCount
    })
  }

  const runRegenerateAction = async (pose: PetActionId): Promise<void> => {
    const animation = projectRef.current.animations[pose]
    const frames = animation?.frames ?? []
    if (frames.length === 0) return
    if (frames.length === 1) {
      await runGenerationTasks('action', [{ mode: 'replace', pose, frameId: frames[0].id }])
      return
    }

    await runActionSheetGeneration({
      kind: 'action',
      pose,
      frameCount: frames.length,
      actionDescription: animation?.description ?? '',
      expectedFrameIds: frames.map((frame) => frame.id)
    })
  }

  const retryGeneration = async (): Promise<void> => {
    const retry = generation?.retry
    if (!retry || generation?.running) return
    if (retry.type === 'action-sheet') {
      await runActionSheetGeneration(retry.request)
      return
    }
    await runGenerationTasks(generation.kind, retry.tasks)
  }

  return {
    generation,
    modelId,
    isGptImage,
    runGenerationTasks,
    runAppendFrames,
    runCreateAction,
    runRegenerateAction,
    retryGeneration,
    cancelGeneration: () => abortRef.current?.abort(),
    clearGeneration: () => setGeneration(null)
  }
}
