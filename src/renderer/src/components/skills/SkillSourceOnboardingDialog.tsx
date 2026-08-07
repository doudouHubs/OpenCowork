import { useEffect, useState } from 'react'
import { FolderTree, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SkillCatalogSource } from '../../../../shared/skill-catalog-types'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@renderer/components/ui/dialog'
import { Switch } from '@renderer/components/ui/switch'

type SkillSourceOnboardingDialogProps = {
  open: boolean
  sources: SkillCatalogSource[]
  onOpenChange: (open: boolean) => void
  onConfirm: (enabledSourceIds: Set<string>) => Promise<void>
}

export function SkillSourceOnboardingDialog({
  open,
  sources,
  onOpenChange,
  onConfirm
}: SkillSourceOnboardingDialogProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const compatibleSources = sources.filter((source) => source.kind !== 'opencowork-local')
  const [enabledSourceIds, setEnabledSourceIds] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setEnabledSourceIds(
      new Set(compatibleSources.filter((source) => source.enabled).map((source) => source.id))
    )
  }, [open, sources])

  const toggleSource = (sourceId: string, enabled: boolean): void => {
    setEnabledSourceIds((current) => {
      const next = new Set(current)
      if (enabled) next.add(sourceId)
      else next.delete(sourceId)
      return next
    })
  }

  const handleConfirm = async (): Promise<void> => {
    setSaving(true)
    try {
      await onConfirm(enabledSourceIds)
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('skillsPage.codexSourcesDetected', { defaultValue: 'Codex skills detected' })}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm leading-6 text-muted-foreground">
            {t('skillsPage.codexSourcesDetectedDescription', {
              defaultValue:
                'Choose packages to mount. They remain read-only in their original location; fork a skill later when you need an editable local copy.'
            })}
          </p>

          <div className="divide-y rounded-md border">
            {compatibleSources.map((source) => (
              <div key={source.id} className="flex items-start gap-3 px-3 py-3">
                <FolderTree className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {source.displayName}
                    <ShieldCheck className="size-3.5 text-muted-foreground" />
                  </div>
                  <p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">
                    {source.rootPath}
                  </p>
                </div>
                <Switch
                  checked={enabledSourceIds.has(source.id)}
                  onCheckedChange={(enabled) => toggleSource(source.id, enabled)}
                  aria-label={source.displayName}
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
              {t('skillsPage.later', { defaultValue: 'Later' })}
            </Button>
            <Button onClick={() => void handleConfirm()} disabled={saving}>
              {t('skillsPage.mountSelected', { defaultValue: 'Mount selected' })}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
