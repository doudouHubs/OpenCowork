import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ImageOff, Loader2, Play, Plus, Trash2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { confirm } from '@renderer/components/ui/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { extractPetAtlasFrameDataUrl } from '@renderer/lib/pet/pet-atlas-runtime'
import {
  PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH,
  getPetAtlasActionKeys,
  isBuiltinPetAction,
  PET_BEHAVIOR_KEYS,
  PET_POSE_KEYS,
  type PetActionId
} from '../../../../../shared/pet-atlas'
import type { PetStudioProject, PetStudioProjectAction } from './pet-studio-model'

// 当前阶段只隐藏自定义行为入口，保留底层数据与运行时分支，避免旧皮肤在再次保存时丢失配置。
const CUSTOM_BEHAVIOR_UI_ENABLED = false

interface PetBehaviorEditorProps {
  project: PetStudioProject
  busy: boolean
  selectedBehaviorId: string
  onSelectBehavior: (behaviorId: string) => void
  onRandomPreview: (pose: PetActionId) => void
  dispatch: (action: PetStudioProjectAction) => void
}

interface FrameArtworkProps {
  project: PetStudioProject
  pose: PetActionId
  className?: string
}

/**
 * 行为卡片只需要首帧缩略图，统一走 atlas 的裁剪接口，避免把整张精灵图塞进列表。
 * file 帧自带 dataUrl，导入 atlas 的帧则按需异步读取并由运行时缓存。
 */
function FrameArtwork({ project, pose, className }: FrameArtworkProps): React.JSX.Element {
  const frame = project.animations[pose]?.frames[0]
  const [src, setSrc] = useState(frame?.source.kind === 'file' ? frame.source.dataUrl : '')
  const [loading, setLoading] = useState(frame?.source.kind === 'atlas')

  useEffect(() => {
    if (!frame) {
      setSrc('')
      setLoading(false)
      return
    }
    if (frame.source.kind === 'file') {
      setSrc(frame.source.dataUrl)
      setLoading(false)
      return
    }
    const atlas = project.source.atlas
    if (!atlas) {
      setSrc('')
      setLoading(false)
      return
    }
    let disposed = false
    setSrc('')
    setLoading(true)
    void extractPetAtlasFrameDataUrl(atlas, frame.source.pose, frame.source.frameIndex).then(
      (dataUrl) => {
        if (disposed) return
        setSrc(dataUrl ?? '')
        setLoading(false)
      },
      () => {
        if (!disposed) setLoading(false)
      }
    )
    return () => {
      disposed = true
    }
  }, [frame, project.source.atlas])

  if (!frame) return <ImageOff className="size-4 text-muted-foreground/60" />
  if (loading) return <Loader2 className="size-4 animate-spin text-muted-foreground" />
  if (!src) return <ImageOff className="size-4 text-muted-foreground/60" />
  return <img src={src} alt="" draggable={false} className={className} />
}

function slugifyBehaviorId(name: string, existingIds: Set<string>): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const base = `behavior-${slug || 'custom'}`.slice(0, PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH)
  let candidate = base
  let suffix = 2
  while (existingIds.has(candidate)) {
    const suffixText = `-${suffix}`
    candidate = `${base.slice(0, PET_ATLAS_MAX_BEHAVIOR_ID_LENGTH - suffixText.length)}${suffixText}`
    suffix += 1
  }
  return candidate
}

export function PetBehaviorEditor({
  project,
  busy,
  selectedBehaviorId,
  onSelectBehavior,
  onRandomPreview,
  dispatch
}: PetBehaviorEditorProps): React.JSX.Element {
  const { t } = useTranslation('pet')
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [newBehaviorName, setNewBehaviorName] = useState('')

  const behaviorEntries = Object.entries(project.behaviors)
  const builtinEntries = behaviorEntries.filter(([behaviorId]) =>
    (PET_BEHAVIOR_KEYS as readonly string[]).includes(behaviorId)
  )
  const customEntries = behaviorEntries.filter(
    ([behaviorId]) => !(PET_BEHAVIOR_KEYS as readonly string[]).includes(behaviorId)
  )
  const selectedEntry = CUSTOM_BEHAVIOR_UI_ENABLED
    ? project.behaviors[selectedBehaviorId]
      ? ([selectedBehaviorId, project.behaviors[selectedBehaviorId]] as const)
      : behaviorEntries[0]
    : (builtinEntries.find(([behaviorId]) => behaviorId === selectedBehaviorId) ??
      builtinEntries[0])
  const selectedBehavior = selectedEntry?.[1]
  const selectedId = selectedEntry?.[0] ?? ''

  useEffect(() => {
    if (!selectedId || selectedBehaviorId === selectedId) return
    // 旧会话可能残留自定义行为选中项；隐藏入口后必须回到可见的内置行为。
    onSelectBehavior(selectedId)
  }, [onSelectBehavior, selectedBehaviorId, selectedId])

  const getBehaviorLabel = (behaviorId: string, label?: string): string => {
    if (label?.trim()) return label
    const poseFallback: Record<string, string> = { feed: 'eat', drag: 'held' }
    return t(`poses.${poseFallback[behaviorId] ?? behaviorId}`, { defaultValue: behaviorId })
  }

  // 行为动作数量很小，直接计算可预览集合，避免对可变工程对象做不可靠的手动缓存。
  const availablePreviewPoses = selectedBehavior
    ? selectedBehavior.actions.filter((pose) => (project.animations[pose]?.frames.length ?? 0) > 0)
    : []

  const actionIds = [
    ...PET_POSE_KEYS,
    ...getPetAtlasActionKeys(project.animations).filter((actionId) => !isBuiltinPetAction(actionId))
  ]

  const getActionLabel = (actionId: PetActionId): string => {
    if (isBuiltinPetAction(actionId)) return t(`poses.${actionId}`, { defaultValue: actionId })
    return project.animations[actionId]?.label?.trim() || actionId
  }

  const toggleAction = (pose: PetActionId): void => {
    if (!selectedBehavior || !selectedId) return
    const active = selectedBehavior.actions.includes(pose)
    // 空动作集无法在运行时播放，最后一个动作必须保留；其余动作可自由切换。
    if (active && selectedBehavior.actions.length === 1) return
    const actions = active
      ? selectedBehavior.actions.filter((candidate) => candidate !== pose)
      : [...selectedBehavior.actions, pose]
    dispatch({ type: 'set-behavior-actions', behaviorId: selectedId, actions })
  }

  const addBehavior = (): void => {
    const label = newBehaviorName.trim()
    if (!label) return
    const behaviorId = slugifyBehaviorId(label, new Set(Object.keys(project.behaviors)))
    dispatch({
      type: 'add-behavior',
      behaviorId,
      behavior: { label, actions: ['idle'] }
    })
    onSelectBehavior(behaviorId)
    setNewBehaviorName('')
    setAddDialogOpen(false)
  }

  const deleteBehavior = (behaviorId: string): void => {
    void confirm({
      title: t('studio.editor.deleteBehavior', { defaultValue: 'Delete behavior' }),
      description: t('studio.editor.deleteBehaviorConfirm', {
        defaultValue: 'Delete this behavior?'
      }),
      confirmLabel: t('common.action.confirm', { defaultValue: 'Delete' }),
      variant: 'destructive'
    }).then((accepted) => {
      if (!accepted) return
      dispatch({ type: 'delete-behavior', behaviorId })
      if (behaviorId === selectedId) {
        const fallback = behaviorEntries.find(([candidate]) => candidate !== behaviorId)?.[0]
        if (fallback) onSelectBehavior(fallback)
      }
    })
  }

  const renderBehaviorButton = (behaviorId: string, label?: string, custom = false) => (
    <div key={behaviorId} className="group flex min-w-0 items-center gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => onSelectBehavior(behaviorId)}
        className={`min-w-0 flex-1 rounded-md border px-2.5 py-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-60 ${
          behaviorId === selectedId
            ? 'border-primary/60 bg-primary/10 text-foreground'
            : 'border-border/60 bg-background/50 text-muted-foreground hover:border-border hover:text-foreground'
        }`}
      >
        <span className="block truncate text-xs font-medium">
          {getBehaviorLabel(behaviorId, label)}
        </span>
        <span className="mt-0.5 block text-[10px] text-muted-foreground">
          {t('studio.editor.behaviorActionCount', {
            defaultValue: '{{count}} actions',
            count: project.behaviors[behaviorId]?.actions.length ?? 0
          })}
        </span>
      </button>
      {custom ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          title={t('studio.editor.deleteBehavior', { defaultValue: 'Delete behavior' })}
          disabled={busy}
          onClick={() => deleteBehavior(behaviorId)}
          className="shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Trash2 />
        </Button>
      ) : null}
    </div>
  )

  return (
    <section className="space-y-3 rounded-md border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">
            {t('studio.editor.behaviorSection', { defaultValue: 'Behavior action sets' })}
          </p>
          <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-muted-foreground">
            {t('studio.editor.behaviorHint', {
              defaultValue: 'Each behavior randomly chooses one action from its assigned set.'
            })}
          </p>
        </div>
        {CUSTOM_BEHAVIOR_UI_ENABLED ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setNewBehaviorName('')
              setAddDialogOpen(true)
            }}
          >
            <Plus className="size-3.5" />
            {t('studio.editor.addBehavior', { defaultValue: 'Add behavior' })}
          </Button>
        ) : null}
      </div>

      {behaviorEntries.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/60 px-3 py-8 text-center text-xs text-muted-foreground">
          {t('studio.editor.noBehaviors', { defaultValue: 'No behaviors configured.' })}
        </div>
      ) : (
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(150px,0.28fr)_minmax(0,0.72fr)]">
          <aside className="min-w-0 space-y-3 rounded-md border border-border/50 bg-background/35 p-2">
            <div>
              <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('studio.editor.builtinBehavior', { defaultValue: 'Built-in' })}
              </p>
              <div className="mt-1.5 space-y-1">
                {builtinEntries.map(([behaviorId, behavior]) =>
                  renderBehaviorButton(behaviorId, behavior.label)
                )}
              </div>
            </div>
            {CUSTOM_BEHAVIOR_UI_ENABLED ? (
              <div>
                <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t('studio.editor.customBehavior', { defaultValue: 'Custom' })}
                </p>
                <div className="mt-1.5 space-y-1">
                  {customEntries.length > 0 ? (
                    customEntries.map(([behaviorId, behavior]) =>
                      renderBehaviorButton(behaviorId, behavior.label, true)
                    )
                  ) : (
                    <p className="px-1 py-2 text-[10px] text-muted-foreground">
                      {t('studio.editor.noCustomBehaviors', {
                        defaultValue: 'No custom behaviors yet.'
                      })}
                    </p>
                  )}
                </div>
              </div>
            ) : null}
          </aside>

          {selectedBehavior && selectedId ? (
            <div className="min-w-0 space-y-3 rounded-md border border-border/50 bg-background/35 p-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <label className="min-w-48 flex-1 space-y-1">
                  <span className="text-[10px] text-muted-foreground">
                    {t('studio.editor.behaviorLabel', { defaultValue: 'Behavior name' })}
                  </span>
                  <Input
                    value={getBehaviorLabel(selectedId, selectedBehavior.label)}
                    onChange={(event) =>
                      dispatch({
                        type: 'set-behavior-label',
                        behaviorId: selectedId,
                        label: event.target.value
                      })
                    }
                    placeholder={t('studio.editor.behaviorLabelPlaceholder', {
                      defaultValue: 'For example: Feast'
                    })}
                    maxLength={80}
                    disabled={busy}
                    className="h-8 text-xs"
                  />
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy || availablePreviewPoses.length === 0}
                  title={t('studio.editor.randomPreview', {
                    defaultValue: 'Preview a random configured action'
                  })}
                  onClick={() => {
                    const pose =
                      availablePreviewPoses[
                        Math.floor(Math.random() * availablePreviewPoses.length)
                      ]
                    if (pose) onRandomPreview(pose)
                  }}
                >
                  <Play className="size-3.5" />
                  {t('studio.editor.randomPreview', { defaultValue: 'Random preview' })}
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium">
                    {t('studio.editor.behaviorActions', { defaultValue: 'Actions' })}
                  </p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {t('studio.editor.behaviorActionsHint', {
                      defaultValue:
                        'Select one or more actions. The runtime picks one when the behavior starts.'
                    })}
                  </p>
                </div>
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {selectedBehavior.actions.length}{' '}
                  {t('studio.editor.selectedActions', { defaultValue: 'selected' })}
                </span>
              </div>

              <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                {actionIds.map((pose) => {
                  const animation = project.animations[pose]
                  const frameCount = animation?.frames.length ?? 0
                  const active = selectedBehavior.actions.includes(pose)
                  const cannotRemove = active && selectedBehavior.actions.length === 1
                  return (
                    <button
                      key={pose}
                      type="button"
                      disabled={busy || cannotRemove}
                      aria-pressed={active}
                      onClick={() => toggleAction(pose)}
                      className={`group relative min-w-0 overflow-hidden rounded-md border text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        active
                          ? 'border-primary/70 bg-primary/10 ring-1 ring-primary/20'
                          : 'border-border/60 bg-background/50 hover:border-border hover:bg-background'
                      }`}
                    >
                      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-muted/35">
                        <FrameArtwork
                          project={project}
                          pose={pose}
                          className="max-h-[90%] max-w-[90%] object-contain"
                        />
                        {active ? (
                          <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                            <Check className="size-3" />
                          </span>
                        ) : null}
                      </div>
                      <div className="min-w-0 p-2">
                        <p className="truncate text-xs font-medium">{getActionLabel(pose)}</p>
                        <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                          {frameCount > 0
                            ? t('studio.editor.frameCount', {
                                count: frameCount,
                                max: 8,
                                defaultValue: '{{count}} frames'
                              })
                            : t('studio.editor.ungeneratedAction', {
                                defaultValue: 'Not generated'
                              })}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>

              {selectedBehavior.actions.length === 1 ? (
                <p className="text-[10px] text-muted-foreground">
                  {t('studio.editor.behaviorAtLeastOneAction', {
                    defaultValue: 'Keep at least one action assigned.'
                  })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {CUSTOM_BEHAVIOR_UI_ENABLED ? (
        <Dialog
          open={addDialogOpen}
          onOpenChange={(open) => {
            if (!busy) setAddDialogOpen(open)
          }}
        >
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>
                {t('studio.editor.addBehavior', { defaultValue: 'Add behavior' })}
              </DialogTitle>
              <DialogDescription>
                {t('studio.editor.addBehaviorPrompt', {
                  defaultValue: 'Enter a name. The behavior ID is generated automatically.'
                })}
              </DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              value={newBehaviorName}
              onChange={(event) => setNewBehaviorName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && newBehaviorName.trim()) addBehavior()
              }}
              placeholder={t('studio.editor.behaviorLabelPlaceholder', {
                defaultValue: 'For example: Feast'
              })}
              maxLength={80}
              disabled={busy}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setAddDialogOpen(false)}
              >
                {t('common.action.cancel', { defaultValue: 'Cancel' })}
              </Button>
              <Button
                type="button"
                disabled={busy || !newBehaviorName.trim()}
                onClick={addBehavior}
              >
                <Plus className="size-3.5" />
                {t('studio.editor.addBehavior', { defaultValue: 'Add behavior' })}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  )
}
