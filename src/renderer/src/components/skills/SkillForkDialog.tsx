import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkillForkResult } from '../../../../shared/skill-catalog-types'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'

type SkillForkDialogProps = {
  open: boolean
  suggestedName: string
  onOpenChange: (open: boolean) => void
  onConfirm: (targetName: string) => Promise<SkillForkResult>
}

export function SkillForkDialog({
  open,
  suggestedName,
  onOpenChange,
  onConfirm
}: SkillForkDialogProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const [targetName, setTargetName] = useState(suggestedName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setTargetName(suggestedName)
    setError(null)
  }, [open, suggestedName])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const normalizedName = targetName.trim()
    if (!normalizedName) {
      setError(t('skillsPage.forkNameRequired', { defaultValue: 'A local skill name is required.' }))
      return
    }

    setSaving(true)
    setError(null)
    try {
      const result = await onConfirm(normalizedName)
      if (result.success) {
        onOpenChange(false)
        return
      }
      setError(result.error ?? t('skillsPage.forkFailed', { defaultValue: 'Unable to fork skill' }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('skillsPage.forkTitle', { defaultValue: 'Fork skill locally' })}</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="space-y-2">
            <label htmlFor="fork-skill-name" className="text-sm font-medium">
              {t('skillsPage.forkNameLabel', { defaultValue: 'Local skill name' })}
            </label>
            <Input
              id="fork-skill-name"
              autoFocus
              value={targetName}
              onChange={(event) => setTargetName(event.target.value)}
              disabled={saving}
            />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button type="submit" disabled={saving}>
              {t('skillsPage.forkConfirm', { defaultValue: 'Fork' })}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
