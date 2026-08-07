import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImageOff, Loader2, Plus, Trash2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { extractPetAtlasFrameDataUrl } from '@renderer/lib/pet/pet-atlas-runtime'
import {
  getPetAtlasActionKeys,
  isBuiltinPetAction,
  PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH,
  PET_ATLAS_MAX_ACTION_LABEL_LENGTH,
  PET_ATLAS_MAX_FRAMES_PER_ACTION,
  PET_POSE_KEYS,
  type PetActionId
} from '../../../../../shared/pet-atlas'
import type { PetStudioProject } from './pet-studio-model'

export interface PetActionListProps {
  project: PetStudioProject
  selectedPose: PetActionId
  busy: boolean
  onSelectPose: (pose: PetActionId) => void
  onAddAction: (request: { label: string; description: string; frameCount: number }) => void
  onDeleteAction: (actionId: PetActionId) => void
}

interface PoseThumbnailProps {
  project: PetStudioProject
  pose: PetActionId
}

/**
 * 动作首帧可能来自新生成的本地文件，也可能仍然引用旧 atlas；统一在这里异步解析，
 * 列表本身只负责展示和切换，避免父页面被图片加载状态牵扯。
 */
function PoseThumbnail({ project, pose }: PoseThumbnailProps): React.JSX.Element {
  const frame = project.animations[pose]?.frames[0]
  const [src, setSrc] = useState<string | null>(() =>
    frame?.source.kind === 'file' ? frame.source.dataUrl : null
  )
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let disposed = false

    if (!frame) {
      setSrc(null)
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
      setSrc(null)
      setLoading(false)
      return
    }

    setSrc(null)
    setLoading(true)
    void extractPetAtlasFrameDataUrl(atlas, frame.source.pose, frame.source.frameIndex).then(
      (dataUrl) => {
        if (disposed) return
        setSrc(dataUrl)
        setLoading(false)
      }
    )

    return () => {
      disposed = true
    }
  }, [frame, project.source.atlas])

  if (loading) return <Loader2 className="size-4 animate-spin text-muted-foreground" />
  if (src) {
    return (
      <img src={src} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
    )
  }
  return <ImageOff className="size-4 text-muted-foreground/70" aria-hidden="true" />
}

export function PetActionList({
  project,
  selectedPose,
  busy,
  onSelectPose,
  onAddAction,
  onDeleteAction
}: PetActionListProps): React.JSX.Element {
  const { t } = useTranslation('pet')
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [actionLabel, setActionLabel] = useState('')
  const [actionDescription, setActionDescription] = useState('')
  const [actionFrameCount, setActionFrameCount] = useState(4)
  const actionIds = [
    ...PET_POSE_KEYS,
    ...getPetAtlasActionKeys(project.animations).filter((actionId) => !isBuiltinPetAction(actionId))
  ]

  const submitAddAction = (): void => {
    const label = actionLabel.trim()
    if (
      !label ||
      !Number.isInteger(actionFrameCount) ||
      actionFrameCount < 1 ||
      actionFrameCount > PET_ATLAS_MAX_FRAMES_PER_ACTION
    ) {
      return
    }
    onAddAction({
      label,
      description: actionDescription.trim(),
      frameCount: actionFrameCount
    })
    setAddDialogOpen(false)
    setActionLabel('')
    setActionDescription('')
    setActionFrameCount(4)
  }

  return (
    <nav aria-label={t('studio.editor.stepPoses')} className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium">
          {t('studio.editor.actions', { defaultValue: 'Actions' })}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setAddDialogOpen(true)}
        >
          <Plus className="size-3.5" />
          {t('studio.editor.addAction', { defaultValue: 'Add action' })}
        </Button>
      </div>
      <div className="flex flex-nowrap gap-2 overflow-x-auto pb-2 md:max-h-[min(62vh,42rem)] md:flex-col md:overflow-x-hidden md:overflow-y-auto md:pr-1">
        {actionIds.map((actionId) => {
          const animation = project.animations[actionId]
          const frameCount = animation?.frames.length ?? 0
          const selected = actionId === selectedPose
          const actionLabel = isBuiltinPetAction(actionId)
            ? t(`poses.${actionId}`, { defaultValue: actionId })
            : animation?.label?.trim() || actionId
          const empty = frameCount === 0

          return (
            <div
              key={actionId}
              className={`group flex w-52 shrink-0 items-center gap-1 rounded-md border p-1.5 transition-colors md:w-full ${
                selected
                  ? 'border-primary bg-primary/10 text-foreground shadow-sm'
                  : 'border-border/60 bg-background/50 text-foreground hover:border-border hover:bg-accent/50'
              }`}
            >
              <button
                type="button"
                disabled={busy}
                aria-current={selected ? 'page' : undefined}
                aria-label={`${actionLabel} · ${t('studio.editor.totalFrames', { count: frameCount })}`}
                onClick={() => onSelectPose(actionId)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span
                  className={`flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border bg-muted/30 ${
                    selected ? 'border-primary/40' : 'border-border/50'
                  }`}
                >
                  <PoseThumbnail project={project} pose={actionId} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{actionLabel}</span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                    {t('studio.editor.totalFrames', { count: frameCount })}
                  </span>
                  {empty ? (
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {t('studio.editor.emptyAction')}
                    </span>
                  ) : null}
                </span>
              </button>
              {!isBuiltinPetAction(actionId) ? (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  title={t('studio.editor.deleteAction', { defaultValue: 'Delete action' })}
                  disabled={busy}
                  onClick={() => onDeleteAction(actionId)}
                  className="shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <Trash2 />
                </Button>
              ) : null}
            </div>
          )
        })}
      </div>

      <Dialog
        open={addDialogOpen}
        onOpenChange={(open) => {
          if (!busy) setAddDialogOpen(open)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('studio.editor.addAction', { defaultValue: 'Add action' })}
            </DialogTitle>
            <DialogDescription>
              {t('studio.editor.addActionPrompt', {
                defaultValue: 'Describe the action and the image model will generate its frames.'
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">
                {t('studio.editor.actionName', { defaultValue: 'Action name' })}
              </span>
              <Input
                autoFocus
                value={actionLabel}
                onChange={(event) => setActionLabel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && actionLabel.trim()) submitAddAction()
                }}
                placeholder={t('studio.editor.actionNamePlaceholder', {
                  defaultValue: 'For example: Shake tail'
                })}
                maxLength={PET_ATLAS_MAX_ACTION_LABEL_LENGTH}
                disabled={busy}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">
                {t('studio.editor.actionDescription', { defaultValue: 'Action description' })}
              </span>
              <Textarea
                value={actionDescription}
                onChange={(event) => setActionDescription(event.target.value)}
                placeholder={t('studio.editor.actionDescriptionPlaceholder')}
                maxLength={PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH}
                rows={4}
                disabled={busy}
                className="resize-none text-sm"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">
                {t('studio.editor.actionFrameCount', { defaultValue: 'Frames to generate' })}
              </span>
              <Input
                type="number"
                min={1}
                max={PET_ATLAS_MAX_FRAMES_PER_ACTION}
                step={1}
                value={actionFrameCount}
                onChange={(event) => setActionFrameCount(Number(event.target.value))}
                disabled={busy}
                className="h-9 tabular-nums"
              />
            </label>
          </div>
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
              disabled={
                busy ||
                !actionLabel.trim() ||
                !Number.isInteger(actionFrameCount) ||
                actionFrameCount < 1 ||
                actionFrameCount > PET_ATLAS_MAX_FRAMES_PER_ACTION
              }
              onClick={submitAddAction}
            >
              <Plus className="size-3.5" />
              {t('studio.editor.generateFrames', { count: actionFrameCount })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </nav>
  )
}
