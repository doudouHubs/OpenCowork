import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { nanoid } from 'nanoid'
import { toast } from 'sonner'
import {
  ChevronDown,
  ChevronUp,
  Check,
  Copy,
  ImagePlus,
  Layers3,
  Loader2,
  PawPrint,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Wand2,
  X
} from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { confirm } from '@renderer/components/ui/confirm-dialog'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { Textarea } from '@renderer/components/ui/textarea'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { IPC } from '@renderer/lib/ipc/channels'
import { DEFAULT_PET_ATLAS, resolvePetSkinAtlas } from '@renderer/lib/pet/pet-atlas-runtime'
import { PET_POSE_KEYS, type PetPoseKey } from '@renderer/lib/pet/pet-pose-prompts'
import { useProviderStore } from '@renderer/stores/provider-store'
import { getPetsDir, usePetSkinStore } from '@renderer/stores/pet-skin-store'
import { PetActionList } from './PetActionList'
import { PetActionTimeline } from './PetActionTimeline'
import { PetBehaviorEditor } from './PetBehaviorEditor'
import {
  createBlankPetStudioProject,
  createImportedPetStudioProject,
  createPetStudioActionId,
  fingerprintPetStudioProject,
  toPetAtlasPackBehaviors,
  toPetAtlasPackAnimations,
  type PetStudioProject,
  type PetStudioProjectAction
} from './pet-studio-model'
import {
  usePetStudioSessionStore,
  type PetStudioEditorMode,
  type PetStudioImageQuality
} from './pet-studio-session-store'
import {
  parsePetStudioReference,
  toPetStudioModelSelection,
  usePetStudioGeneration,
  type PetStudioCreateActionRequest,
  type PetStudioGenerationTask
} from './use-pet-studio-generation'
import {
  getPetAtlasActionKeys,
  isBuiltinPetAction,
  type PetActionId,
  type PetAtlasPackResponse,
  type PetAtlasSourceAtlas
} from '../../../../../shared/pet-atlas'

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function createSkinDirName(name: string): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'pet'
  return `${slug}-${Date.now().toString(36)}-${nanoid(6)}`
}

export function PetStudioTab(): React.JSX.Element {
  const { t } = useTranslation('pet')
  const providers = useProviderStore((state) => state.providers)
  const skins = usePetSkinStore((state) => state.skins)
  const {
    project,
    baselineProject,
    baselineFingerprint,
    sourceSelection,
    selection,
    quality,
    editorMode,
    appearanceInstruction,
    selectedPoses,
    selectedPose,
    selectedFrameId,
    selectedBehaviorId,
    referenceImage,
    saving,
    setSession,
    dispatchProject: dispatchSessionProject,
    loadProject,
    beginSave,
    finishSave,
    commitSavedProject
  } = usePetStudioSessionStore()
  const projectRef = useRef(project)
  const [loadingSource, setLoadingSource] = useState(false)
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(true)
  const referenceFileRef = useRef<HTMLInputElement | null>(null)
  const sourceLoadRevisionRef = useRef(0)

  const dispatchProject = (action: PetStudioProjectAction): void => {
    projectRef.current = dispatchSessionProject(action)
  }

  const {
    generation,
    modelId,
    isGptImage,
    runGenerationTasks,
    runAppendFrames,
    runCreateAction,
    runRegenerateAction,
    retryGeneration,
    cancelGeneration,
    clearGeneration
  } = usePetStudioGeneration({
    projectRef,
    dispatchProject,
    selection,
    quality,
    referenceImage,
    selectedPose,
    onSelectFrame: (selectedFrameId) => setSession({ selectedFrameId }),
    onSelectPose: (selectedPose) => setSession({ selectedPose })
  })

  useEffect(() => {
    projectRef.current = project
  }, [project])

  useEffect(() => {
    void usePetSkinStore.getState().scan()
  }, [])

  const fingerprint = fingerprintPetStudioProject(project)
  const dirty = fingerprint !== baselineFingerprint

  useEffect(() => {
    void ipcClient.invoke(IPC.PET_STUDIO_SET_DIRTY, { dirty })
  }, [dirty])

  useEffect(() => {
    return () => {
      // 离开 Settings 只卸载页面，不代表用户放弃草稿；仅废止尚未提交的来源读取。
      sourceLoadRevisionRef.current += 1
    }
  }, [])

  const currentFrames = project.animations[selectedPose]?.frames
  useEffect(() => {
    if (selectedFrameId && currentFrames?.some((frame) => frame.id === selectedFrameId)) return
    const nextFrameId = currentFrames?.[0]?.id ?? null
    if (nextFrameId !== selectedFrameId) setSession({ selectedFrameId: nextFrameId })
  }, [currentFrames, selectedFrameId, setSession])

  useEffect(() => {
    if (project.behaviors[selectedBehaviorId]) return
    const fallbackBehaviorId = Object.keys(project.behaviors)[0] ?? 'feed'
    if (fallbackBehaviorId !== selectedBehaviorId) {
      setSession({ selectedBehaviorId: fallbackBehaviorId })
    }
  }, [project.behaviors, selectedBehaviorId, setSession])

  const imageModelGroups = useMemo(
    () =>
      providers
        .filter((provider) => provider.enabled)
        .map((provider) => ({
          provider,
          models: provider.models.filter(
            (model) => model.enabled && (model.category ?? 'chat') === 'image'
          )
        }))
        .filter((group) => group.models.length > 0),
    [providers]
  )

  const busy = generation?.running === true || saving || loadingSource

  const getActionLabel = (actionId: PetActionId): string =>
    isBuiltinPetAction(actionId)
      ? t(`poses.${actionId}`, { defaultValue: actionId })
      : project.animations[actionId]?.label?.trim() || actionId

  const setEditorMode = (nextMode: PetStudioEditorMode): void => {
    if (busy || nextMode === editorMode) return
    setSession({ editorMode: nextMode })
  }

  const attachReferenceFile = (file: File | null | undefined): void => {
    if (!file || !file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = () => {
      const reference = parsePetStudioReference(String(reader.result ?? ''))
      if (reference) setSession({ referenceImage: reference })
    }
    reader.readAsDataURL(file)
  }

  const setLoadedProject = (
    nextProject: PetStudioProject,
    sourceValue: string,
    saveRevision?: number
  ): boolean => {
    let accepted = true
    if (saveRevision === undefined) loadProject(nextProject, sourceValue)
    else accepted = commitSavedProject(saveRevision, nextProject, sourceValue)
    if (!accepted) return false
    projectRef.current = nextProject
    // 保存可能在页面卸载后才结束，直接同步 Main，不能只依赖已卸载组件的 dirty effect。
    void ipcClient.invoke(IPC.PET_STUDIO_SET_DIRTY, { dirty: false })
    clearGeneration()
    return true
  }

  const loadSource = async (value: string): Promise<void> => {
    const currentSession = usePetStudioSessionStore.getState()
    if (
      value === currentSession.sourceSelection ||
      generation?.running === true ||
      currentSession.saving
    ) {
      return
    }

    const revision = ++sourceLoadRevisionRef.current
    setLoadingSource(true)
    try {
      const hasUnsavedChanges =
        fingerprintPetStudioProject(currentSession.project) !== currentSession.baselineFingerprint
      if (hasUnsavedChanges) {
        const accepted = await confirm({
          title: t('studio.editor.unsavedTitle'),
          description: t('studio.editor.unsavedSwitch'),
          confirmLabel: t('studio.editor.discardChanges'),
          variant: 'destructive'
        })
        if (!accepted || revision !== sourceLoadRevisionRef.current) return
      }

      let nextProject: PetStudioProject
      let importedModelId = ''
      if (value === 'new') {
        nextProject = createBlankPetStudioProject()
      } else if (value === 'default') {
        nextProject = createImportedPetStudioProject(DEFAULT_PET_ATLAS)
      } else {
        const skinId = value.startsWith('skin:') ? value.slice(5) : ''
        const skin = skins.find((entry) => entry.id === skinId)
        if (!skin) throw new Error(t('studio.editor.importFailed'))
        const atlas = await resolvePetSkinAtlas(skin)
        if (!atlas) throw new Error(t('studio.editor.importFailed'))
        nextProject = createImportedPetStudioProject(atlas, skin)
        importedModelId = skin.modelId ?? ''
      }

      // 迟到的读取结果只能被丢弃，不能覆盖用户随后选择的新来源。
      if (revision !== sourceLoadRevisionRef.current) return
      setLoadedProject(nextProject, value)

      if (importedModelId) {
        const match = imageModelGroups
          .flatMap((group) => group.models.map((model) => [group.provider.id, model.id] as const))
          .find(([, candidateModelId]) => candidateModelId === importedModelId)
        if (match) {
          setSession({ selection: toPetStudioModelSelection(match[0], match[1]) })
        }
      }
    } catch (error) {
      if (revision === sourceLoadRevisionRef.current) {
        toast.error(error instanceof Error ? error.message : t('studio.editor.importFailed'))
      }
    } finally {
      if (revision === sourceLoadRevisionRef.current) setLoadingSource(false)
    }
  }

  const togglePose = (pose: PetPoseKey): void => {
    if (busy || pose === 'idle') return
    const next = new Set(usePetStudioSessionStore.getState().selectedPoses)
    if (next.has(pose)) next.delete(pose)
    else next.add(pose)
    setSession({ selectedPoses: next })
  }

  const generateNewPet = (): void => {
    if (!project.subject.trim() && !referenceImage) {
      toast.error(t('studio.subjectRequired'))
      return
    }
    const tasks = PET_POSE_KEYS.filter((pose) => selectedPoses.has(pose)).map(
      (pose): PetStudioGenerationTask => ({ mode: 'new', pose })
    )
    void runGenerationTasks('new', tasks)
  }

  const createAction = (request: Omit<PetStudioCreateActionRequest, 'actionId'>): void => {
    const currentProject = projectRef.current
    if (!currentProject.animations.idle?.frames.length) {
      toast.error(t('studio.idleRequired'))
      return
    }
    const actionId = createPetStudioActionId(request.label, Object.keys(currentProject.animations))
    void runCreateAction({ ...request, actionId })
  }

  const addFrames = (request: { count: number; actionDescription: string }): void => {
    void runAppendFrames({
      pose: selectedPose,
      afterId: selectedFrameId ?? undefined,
      count: request.count,
      actionDescription: request.actionDescription
    })
  }

  const deleteAction = async (actionId: PetActionId): Promise<void> => {
    if (isBuiltinPetAction(actionId)) return
    const currentProject = projectRef.current
    // 行为保存的是动作 ID；先阻断引用中的删除，避免导出后运行时静默回退到 idle。
    const referencedBehaviors = Object.entries(currentProject.behaviors).filter(([, behavior]) =>
      behavior.actions.includes(actionId)
    )
    if (referencedBehaviors.length > 0) {
      const behaviorNames = referencedBehaviors
        .map(
          ([behaviorId, behavior]) =>
            behavior.label?.trim() || t(`poses.${behaviorId}`, { defaultValue: behaviorId })
        )
        .join(', ')
      toast.error(
        t('studio.editor.actionReferenceList', {
          defaultValue: 'Assigned behaviors: {{behaviors}}',
          behaviors: behaviorNames
        })
      )
      return
    }
    const accepted = await confirm({
      title: t('studio.editor.deleteAction', { defaultValue: 'Delete action' }),
      description: t('studio.editor.deleteActionConfirm', {
        defaultValue: 'Delete this action?',
        action: currentProject.animations[actionId]?.label ?? actionId
      }),
      confirmLabel: t('common.action.confirm', { defaultValue: 'Delete' }),
      variant: 'destructive'
    })
    if (!accepted) return
    dispatchProject({ type: 'delete-action', actionId })
    if (selectedPose === actionId) {
      const fallbackPose: PetActionId = 'idle'
      setSession({
        selectedPose: fallbackPose,
        selectedFrameId: projectRef.current.animations[fallbackPose]?.frames[0]?.id ?? null
      })
    }
  }

  const previewBehaviorPose = (pose: PetActionId): void => {
    // 随机预览最终落到动作制作模式，用户可以直接看到完整时间轴而不是一张静态卡片。
    setSession({
      editorMode: 'actions',
      selectedPose: pose,
      selectedFrameId: project.animations[pose]?.frames[0]?.id ?? null
    })
  }

  const replaceFrame = (): void => {
    if (!selectedFrameId) return
    void runGenerationTasks('replace', [
      { mode: 'replace', pose: selectedPose, frameId: selectedFrameId }
    ])
  }

  const regenerateAction = async (): Promise<void> => {
    const frames = projectRef.current.animations[selectedPose]?.frames ?? []
    if (frames.length === 0) return
    const accepted = await confirm({
      title: t('studio.editor.regenerateActionConfirmTitle'),
      description: t('studio.editor.generationCallCount', { count: 1 }),
      confirmLabel: t('studio.editor.startGeneration')
    })
    if (!accepted) return
    void runRegenerateAction(selectedPose)
  }

  const restyleProject = async (): Promise<void> => {
    const instruction = appearanceInstruction.trim()
    if (!instruction) {
      toast.error(t('studio.editor.appearanceRequired'))
      return
    }
    const currentProject = projectRef.current
    const idleFrame = currentProject.animations.idle?.frames[0]
    if (!idleFrame) {
      toast.error(t('studio.idleRequired'))
      return
    }
    const orderedFrames = getPetAtlasActionKeys(currentProject.animations).flatMap((pose) =>
      (currentProject.animations[pose]?.frames ?? []).map((frame) => ({ pose, frame }))
    )
    const accepted = await confirm({
      title: t('studio.editor.restyleConfirmTitle'),
      description: t('studio.editor.generationCallCount', { count: orderedFrames.length }),
      confirmLabel: t('studio.editor.startGeneration')
    })
    if (!accepted) return

    const tasks: PetStudioGenerationTask[] = [
      {
        mode: 'identity',
        pose: 'idle',
        frameId: idleFrame.id,
        appearanceInstruction: instruction
      }
    ]
    let previousFrameId = idleFrame.id
    for (const { pose, frame } of orderedFrames) {
      if (frame.id === idleFrame.id) continue
      tasks.push({
        mode: 'restyle',
        pose,
        frameId: frame.id,
        previousFrameId,
        appearanceInstruction: instruction
      })
      previousFrameId = frame.id
    }
    void runGenerationTasks('restyle', tasks)
  }

  const discardChanges = async (): Promise<void> => {
    if (!dirty) return
    const accepted = await confirm({
      title: t('studio.editor.unsavedTitle'),
      description: t('studio.editor.unsavedDiscard'),
      confirmLabel: t('studio.editor.discardChanges'),
      variant: 'destructive'
    })
    if (accepted) setLoadedProject(baselineProject, sourceSelection)
  }

  const saveProject = async (mode: 'update' | 'copy', bind: boolean): Promise<void> => {
    if (busy) return
    const currentProject = projectRef.current
    if (!currentProject.animations.idle?.frames.length) {
      toast.error(t('studio.idleRequired'))
      return
    }
    if (mode === 'update' && !currentProject.source.canUpdate) return

    const saveRevision = beginSave()
    if (saveRevision === null) return
    try {
      const now = Date.now()
      const name = currentProject.name.trim() || currentProject.subject.trim() || 'Pet'
      const dirName = mode === 'update' ? currentProject.source.skinId! : createSkinDirName(name)
      const outputDir =
        mode === 'update' ? currentProject.source.skinPath! : `${await getPetsDir()}/${dirName}`
      const animations = toPetAtlasPackAnimations(currentProject)
      const behaviors = toPetAtlasPackBehaviors(currentProject)
      const requiresSourceAtlas = Object.values(animations).some((animation) =>
        animation?.frames.some((frame) => frame.kind === 'atlas')
      )
      let sourceAtlas: PetAtlasSourceAtlas | undefined
      if (currentProject.source.atlas && requiresSourceAtlas) {
        // 副本读取工程内已缓存的 atlas，来源目录即使被用户删除也不影响草稿另存。
        // 原地更新仍优先读取磁盘活动槽，避免通过 IPC 重传整张大图。
        sourceAtlas =
          mode === 'update' && currentProject.source.kind === 'skin'
            ? {
                kind: 'file',
                path: currentProject.source.atlasPath!,
                manifest: currentProject.source.atlas.manifest
              }
            : {
                kind: 'base64',
                data: currentProject.source.atlas.src,
                manifest: currentProject.source.atlas.manifest
              }
      }
      const packed = (await ipcClient.invoke(IPC.IMAGE_PET_ATLAS_PACK, {
        outputDir,
        metadata: {
          name,
          subject: currentProject.subject.trim(),
          modelId: modelId || currentProject.modelId,
          createdAt: mode === 'update' ? (currentProject.createdAt ?? now) : now,
          updatedAt: now,
          spriteNormalizationVersion: 1
        },
        sourceAtlas,
        animations,
        behaviors
      })) as PetAtlasPackResponse | null
      if (!packed?.manifest || packed.error) {
        throw new Error(packed?.error ?? 'Pet atlas packer did not return a manifest.')
      }

      const skinStore = usePetSkinStore.getState()
      await skinStore.scan()
      const savedSkin = usePetSkinStore.getState().skins.find((skin) => skin.id === dirName)
      if (!savedSkin) throw new Error('Saved pet atlas was not found after scanning.')
      const savedAtlas = await resolvePetSkinAtlas(savedSkin)
      if (!savedAtlas) throw new Error('Saved pet atlas could not be reloaded.')
      const committed = setLoadedProject(
        createImportedPetStudioProject(savedAtlas, savedSkin),
        `skin:${dirName}`,
        saveRevision
      )
      if (!committed) return
      if (bind) skinStore.setActiveSkin(dirName)
      void ipcClient.invoke('pet:sync', {
        kind: 'skin',
        payload: { activeSkinId: usePetSkinStore.getState().activeSkinId }
      })
      toast.success(t(bind ? 'studio.savedAndBound' : 'studio.saved'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      finishSave(saveRevision)
    }
  }

  const existingFrameCount = Object.values(project.animations).reduce(
    (total, animation) => total + (animation?.frames.length ?? 0),
    0
  )
  const progress = generation
    ? Math.round((generation.completed / Math.max(1, generation.total)) * 100)
    : 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/20 p-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <Layers3 className="size-4 shrink-0 text-primary" />
            <h2 className="truncate text-sm font-semibold">
              {project.name.trim() || t('studio.editor.newPet')}
            </h2>
            {dirty ? (
              <span className="shrink-0 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-600">
                {t('studio.editor.unsaved')}
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-600">
                {t('studio.editor.savedState')}
              </span>
            )}
          </div>
        </div>
        <div
          role="tablist"
          aria-label={t('studio.editor.editorMode', { defaultValue: '编辑模式' })}
          className="flex shrink-0 items-center rounded-md border border-border/70 bg-background p-1"
        >
          {(['actions', 'behaviors'] as const).map((mode) => {
            const active = editorMode === mode
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={busy}
                onClick={() => setEditorMode(mode)}
                className={`flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-xs transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                {mode === 'actions' ? (
                  <Layers3 className="size-3.5" />
                ) : (
                  <Settings2 className="size-3.5" />
                )}
                {t(
                  mode === 'actions' ? 'studio.editor.modeActions' : 'studio.editor.modeBehaviors',
                  { defaultValue: mode === 'actions' ? '动作制作' : '行为编排' }
                )}
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="space-y-3">
          <div className="rounded-md border border-border/60 bg-muted/20 p-3">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 text-left"
              onClick={() => setProjectSettingsOpen((open) => !open)}
              aria-expanded={projectSettingsOpen}
            >
              <span className="flex items-center gap-2 text-xs font-medium">
                <Settings2 className="size-3.5 text-muted-foreground" />
                {t('studio.editor.projectSettings', { defaultValue: '项目设置' })}
              </span>
              {projectSettingsOpen ? (
                <ChevronUp className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 text-muted-foreground" />
              )}
            </button>
          </div>

          {projectSettingsOpen ? (
            <div className="space-y-3">
              <section className="space-y-2 rounded-md border border-border/60 bg-muted/20 p-3">
                <p className="text-xs font-medium">{t('studio.editor.source')}</p>
                <Select
                  value={sourceSelection}
                  onValueChange={(value) => void loadSource(value)}
                  disabled={busy}
                >
                  <SelectTrigger className="h-8 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new" className="text-xs">
                      {t('studio.editor.newPet')}
                    </SelectItem>
                    <SelectItem value="default" className="text-xs">
                      {t('studio.defaultSkin')}
                    </SelectItem>
                    {skins.length > 0 ? (
                      <SelectGroup>
                        <SelectLabel className="text-[11px] font-normal text-muted-foreground">
                          {t('studio.skins')}
                        </SelectLabel>
                        {skins.map((skin) => (
                          <SelectItem key={skin.id} value={`skin:${skin.id}`} className="text-xs">
                            {skin.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ) : null}
                  </SelectContent>
                </Select>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {t(
                    project.source.kind === 'new'
                      ? 'studio.editor.newPetHint'
                      : project.source.canUpdate
                        ? 'studio.editor.customImportHint'
                        : 'studio.editor.builtinImportHint'
                  )}
                </p>
              </section>

              <section className="space-y-2 rounded-md border border-border/60 bg-muted/20 p-3">
                <p className="text-xs font-medium">{t('studio.stepModel')}</p>
                {imageModelGroups.length > 0 ? (
                  <>
                    <Select
                      value={selection}
                      onValueChange={(selection) => setSession({ selection })}
                      disabled={busy}
                    >
                      <SelectTrigger className="h-8 w-full text-xs">
                        <SelectValue placeholder={t('studio.modelPlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {imageModelGroups.map((group) => (
                          <SelectGroup key={group.provider.id}>
                            <SelectLabel className="text-[11px] font-normal text-muted-foreground">
                              {group.provider.name}
                            </SelectLabel>
                            {group.models.map((model) => (
                              <SelectItem
                                key={toPetStudioModelSelection(group.provider.id, model.id)}
                                value={toPetStudioModelSelection(group.provider.id, model.id)}
                                className="pl-6 text-xs"
                              >
                                {model.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                    {isGptImage ? (
                      <Select
                        value={quality}
                        onValueChange={(value) =>
                          setSession({ quality: value as PetStudioImageQuality })
                        }
                        disabled={busy}
                      >
                        <SelectTrigger className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(['auto', 'high', 'medium', 'low'] as const).map((value) => (
                            <SelectItem key={value} value={value} className="text-xs">
                              {t(`studio.quality.${value}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : null}
                  </>
                ) : (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {t('studio.noImageModels')}
                  </p>
                )}
              </section>

              <section className="space-y-2 rounded-md border border-border/60 bg-muted/20 p-3">
                <p className="text-xs font-medium">{t('studio.editor.metadata')}</p>
                <Input
                  value={project.name}
                  onChange={(event) =>
                    dispatchProject({ type: 'set-name', name: event.target.value })
                  }
                  placeholder={t('studio.skinNamePlaceholder')}
                  maxLength={30}
                  disabled={busy}
                  className="h-8 text-sm"
                />
                <Textarea
                  value={project.subject}
                  onChange={(event) =>
                    dispatchProject({ type: 'set-subject', subject: event.target.value })
                  }
                  placeholder={t('studio.subjectPlaceholder')}
                  rows={3}
                  disabled={busy}
                  className="resize-none text-sm"
                />
              </section>

              {project.source.kind === 'new' ? (
                <section className="space-y-2 rounded-md border border-border/60 bg-muted/20 p-3">
                  <input
                    ref={referenceFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      attachReferenceFile(event.target.files?.[0])
                      event.target.value = ''
                    }}
                  />
                  {referenceImage ? (
                    <div className="flex items-center gap-2">
                      <img
                        src={referenceImage.preview}
                        alt=""
                        className="size-12 rounded-md object-contain"
                      />
                      <span className="min-w-0 flex-1 text-[11px] text-muted-foreground">
                        {t('studio.referenceActive')}
                      </span>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setSession({ referenceImage: null })}
                      >
                        <X />
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="w-full"
                      disabled={busy}
                      onClick={() => referenceFileRef.current?.click()}
                    >
                      <ImagePlus className="size-3.5" />
                      {t('studio.uploadReference')}
                    </Button>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {PET_POSE_KEYS.map((pose) => {
                      const active = selectedPoses.has(pose)
                      return (
                        <button
                          key={pose}
                          type="button"
                          disabled={busy || pose === 'idle'}
                          onClick={() => togglePose(pose)}
                          className={`rounded-full border px-2 py-1 text-[10px] transition-colors ${
                            active
                              ? 'border-primary/50 bg-primary/10 text-primary'
                              : 'border-border/70 text-muted-foreground'
                          }`}
                        >
                          {t(`poses.${pose}`)}
                        </button>
                      )
                    })}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    disabled={busy}
                    onClick={generateNewPet}
                  >
                    <Wand2 className="size-3.5" />
                    {t('studio.generate')}
                  </Button>
                </section>
              ) : null}

              {project.source.kind !== 'new' || existingFrameCount > 0 ? (
                <section className="space-y-2 rounded-md border border-border/60 bg-muted/20 p-3">
                  <p className="text-xs font-medium">{t('studio.editor.appearanceChange')}</p>
                  <Textarea
                    value={appearanceInstruction}
                    onChange={(event) => setSession({ appearanceInstruction: event.target.value })}
                    placeholder={t('studio.editor.appearancePlaceholder')}
                    rows={3}
                    disabled={busy}
                    className="resize-none text-sm"
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    disabled={busy || existingFrameCount === 0}
                    onClick={() => void restyleProject()}
                  >
                    <Sparkles className="size-3.5" />
                    {t('studio.editor.restyleAll')}
                  </Button>
                </section>
              ) : null}

              {generation ? (
                <section className="space-y-2 rounded-md border border-border/60 p-3">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-muted-foreground">
                      {generation.running
                        ? t('studio.generatingPose', {
                            pose: getActionLabel(generation.currentPose ?? selectedPose)
                          })
                        : generation.error
                          ? t('studio.editor.generationStopped')
                          : t('studio.previewDone', {
                              done: generation.completed,
                              total: generation.total
                            })}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {generation.completed}/{generation.total}
                      {generation.running
                        ? ` · ${formatElapsed(Date.now() - generation.startedAt)}`
                        : ''}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-[width]"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  {generation.error ? (
                    <p
                      className="line-clamp-3 text-[11px] text-destructive"
                      title={generation.error}
                    >
                      {generation.error}
                    </p>
                  ) : null}
                  {generation.running ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="w-full"
                      onClick={cancelGeneration}
                    >
                      {t('studio.cancel')}
                    </Button>
                  ) : generation.retry ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      onClick={() => void retryGeneration()}
                    >
                      <RotateCcw className="size-3.5" />
                      {t('studio.editor.retryRemaining', {
                        count:
                          generation.retry.type === 'tasks'
                            ? generation.retry.tasks.length
                            : generation.retry.request.frameCount
                      })}
                    </Button>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}
        </aside>

        <section className="min-w-0 space-y-4">
          {editorMode === 'actions' ? (
            <div className="grid min-w-0 gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
              <PetActionList
                project={project}
                selectedPose={selectedPose}
                busy={busy}
                onSelectPose={(pose) =>
                  setSession({
                    selectedPose: pose,
                    selectedFrameId: project.animations[pose]?.frames[0]?.id ?? null
                  })
                }
                onAddAction={createAction}
                onDeleteAction={(actionId) => void deleteAction(actionId)}
              />
              <PetActionTimeline
                project={project}
                pose={selectedPose}
                selectedFrameId={selectedFrameId}
                busy={busy}
                activeFrameId={generation?.running ? generation.currentFrameId : null}
                dispatch={dispatchProject}
                onSelectFrame={(selectedFrameId) => setSession({ selectedFrameId })}
                onAddFrames={addFrames}
                onReplaceFrame={replaceFrame}
                onRegenerateAction={() => void regenerateAction()}
                onDeleteAction={() => void deleteAction(selectedPose)}
              />
            </div>
          ) : (
            <PetBehaviorEditor
              project={project}
              busy={busy}
              selectedBehaviorId={selectedBehaviorId}
              onSelectBehavior={(behaviorId) => setSession({ selectedBehaviorId: behaviorId })}
              onRandomPreview={previewBehaviorPose}
              dispatch={dispatchProject}
            />
          )}

          <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/70 bg-background/95 p-3 shadow-lg backdrop-blur">
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              {dirty ? (
                <span>{t('studio.editor.unsaved')}</span>
              ) : (
                <span className="flex items-center gap-1 text-emerald-500">
                  <Check className="size-3.5" />
                  {t('studio.editor.savedState')}
                </span>
              )}
              <span>{t('studio.editor.totalFrames', { count: existingFrameCount })}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {dirty ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void discardChanges()}
                >
                  {t('studio.discard')}
                </Button>
              ) : null}
              {project.source.canUpdate ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !project.animations.idle?.frames.length}
                  onClick={() => void saveProject('update', false)}
                >
                  {saving ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Save className="size-3.5" />
                  )}
                  {t('studio.editor.updateOriginal')}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant={project.source.canUpdate ? 'secondary' : 'default'}
                disabled={busy || !project.animations.idle?.frames.length}
                onClick={() => void saveProject('copy', false)}
              >
                <Copy className="size-3.5" />
                {t('studio.editor.saveCopy')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy || !project.animations.idle?.frames.length}
                onClick={() => void saveProject('copy', true)}
              >
                <PawPrint className="size-3.5" />
                {t('studio.editor.saveCopyAndUse')}
              </Button>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
