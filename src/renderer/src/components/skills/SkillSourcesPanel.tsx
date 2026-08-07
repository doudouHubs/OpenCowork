import {
  AlertTriangle,
  Copy,
  FolderTree,
  RefreshCw,
  ShieldCheck,
  Wrench
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type {
  SkillCatalogDiagnostic,
  SkillCatalogEntry,
  SkillCatalogSource
} from '../../../../shared/skill-catalog-types'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'

type SkillSourcesPanelProps = {
  sources: SkillCatalogSource[]
  entries: SkillCatalogEntry[]
  diagnostics: SkillCatalogDiagnostic[]
  loading: boolean
  onRefresh: () => void
  onSourceEnabledChange: (sourceId: string, enabled: boolean) => void
  onFork: (entry: SkillCatalogEntry) => void
}

export function SkillSourcesPanel({
  sources,
  entries,
  diagnostics,
  loading,
  onRefresh,
  onSourceEnabledChange,
  onFork
}: SkillSourcesPanelProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const entriesBySource = new Map<string, SkillCatalogEntry[]>()
  for (const entry of entries) {
    const sourceEntries = entriesBySource.get(entry.source.id) ?? []
    sourceEntries.push(entry)
    entriesBySource.set(entry.source.id, sourceEntries)
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b px-6 py-4 shrink-0">
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold">
            {t('skillsPage.sourcesTitle', { defaultValue: 'Skill Sources' })}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('skillsPage.sourcesDescription', {
              defaultValue: 'Mounted Codex packages stay read-only until you fork them locally.'
            })}
          </p>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('skillsPage.refreshSources', { defaultValue: 'Refresh sources' })}</TooltipContent>
        </Tooltip>
      </div>

      <div className="flex-1 overflow-y-auto">
        {sources.length === 0 && !loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <FolderTree className="size-9 text-muted-foreground/25" />
            <p className="text-sm text-muted-foreground">
              {t('skillsPage.noSources', { defaultValue: 'No skill sources were detected.' })}
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {sources.map((source) => {
              const sourceEntries = entriesBySource.get(source.id) ?? []
              return (
                <section key={source.id} className="px-6 py-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                      <FolderTree className="size-4 text-muted-foreground" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-medium">{source.displayName}</h2>
                        <Badge variant="outline" className="text-[10px] font-normal">
                          {source.scope}
                        </Badge>
                        {source.readOnly && (
                          <Badge variant="secondary" className="gap-1 text-[10px] font-normal">
                            <ShieldCheck className="size-3" />
                            {t('skillsPage.readOnly', { defaultValue: 'Read-only' })}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                        {source.rootPath}
                      </p>
                    </div>
                    <Switch
                      checked={source.enabled}
                      disabled={loading}
                      onCheckedChange={(enabled) => onSourceEnabledChange(source.id, enabled)}
                      aria-label={t('skillsPage.sourceEnabled', {
                        defaultValue: 'Enable skill source'
                      })}
                    />
                  </div>

                  {sourceEntries.length > 0 && (
                    <div className="mt-4 divide-y border-t">
                      {sourceEntries.map((entry) => (
                        <SourceSkillRow key={entry.id} entry={entry} onFork={() => onFork(entry)} />
                      ))}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )}

        {diagnostics.length > 0 && (
          <section className="border-t px-6 py-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('skillsPage.sourceDiagnostics', { defaultValue: 'Diagnostics' })}
            </h2>
            <div className="mt-2 space-y-2">
              {diagnostics.map((diagnostic, index) => (
                <div
                  key={`${diagnostic.code}:${diagnostic.path ?? index}`}
                  className="flex items-start gap-2 text-xs text-muted-foreground"
                >
                  <AlertTriangle
                    className={
                      diagnostic.severity === 'error'
                        ? 'mt-0.5 size-3.5 shrink-0 text-destructive'
                        : 'mt-0.5 size-3.5 shrink-0 text-amber-500'
                    }
                  />
                  <span>{diagnostic.message}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

function SourceSkillRow({
  entry,
  onFork
}: {
  entry: SkillCatalogEntry
  onFork: () => void
}): React.JSX.Element {
  const { t } = useTranslation('layout')
  const blockedDependencies = entry.dependencyStatus.filter(
    (status) => status.blocking && !status.available
  )

  return (
    <div className="flex items-start gap-3 py-3 pl-11">
      <Wrench className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium">{entry.displayName}</span>
          {!entry.callable && (
            <Badge variant="outline" className="border-amber-500/40 text-[10px] text-amber-700">
              {t('skillsPage.unavailable', { defaultValue: 'Unavailable' })}
            </Badge>
          )}
        </div>
        {entry.description && (
          <p className="mt-0.5 text-xs text-muted-foreground line-clamp-2">{entry.description}</p>
        )}
        <p className="mt-1 break-all font-mono text-[10px] text-muted-foreground/75">{entry.id}</p>
        {blockedDependencies.length > 0 && (
          <p className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">
            {blockedDependencies
              .map((status) => status.message ?? status.dependency.value)
              .join(' · ')}
          </p>
        )}
      </div>
      {entry.readOnly && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7" onClick={onFork}>
              <Copy className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('skillsPage.forkSkill', { defaultValue: 'Fork locally' })}</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}
