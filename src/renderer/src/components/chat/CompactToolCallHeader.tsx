import * as React from 'react'
import { Check, ChevronDown, ChevronRight, Loader2, X } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import type { ToolCallStatus } from '@renderer/lib/agent/types'

export type CompactBadgeTone = 'default' | 'blue' | 'amber' | 'green' | 'red'

export interface CompactToolHeaderBadge {
  label: string
  tone?: CompactBadgeTone
}

export interface CompactToolHeaderModel {
  icon: React.ReactNode
  primary: string
  secondary?: string
  badges: CompactToolHeaderBadge[]
  statusBadge?: React.ReactNode
  title: string
  toolLabel?: string
  namespace?: string
}

interface CompactToolCallHeaderProps {
  model: CompactToolHeaderModel
  status: ToolCallStatus | 'completed'
  statusLabel: string | null
  hasError: boolean
  errorTitle?: string | null
  elapsed: string | null
  open: boolean
}

function compactBadgeClassName(tone: CompactBadgeTone = 'default'): string {
  return tone === 'red'
    ? 'workspace-tool-header__meta workspace-tool-header__meta--error'
    : 'workspace-tool-header__meta'
}

function compactStatusBadgeClassName(status: ToolCallStatus | 'completed'): string {
  return status === 'error' ? compactBadgeClassName('red') : compactBadgeClassName()
}

function compactHeaderStateClassName(
  status: ToolCallStatus | 'completed',
  open: boolean,
  isShellTool: boolean
): string {
  return cn(
    `workspace-tool-header--${status}`,
    open && !isShellTool && 'workspace-tool-header--open'
  )
}

function compactIconShellClassName(
  status: ToolCallStatus | 'completed',
  _isShellTool: boolean
): string {
  return `workspace-tool-header__icon--${status}`
}

function CompactLifecycleGlyph({
  status
}: {
  status: ToolCallStatus | 'completed'
}): React.JSX.Element | null {
  if (status === 'running' || status === 'streaming' || status === 'pending_approval') {
    return <Loader2 className="size-3 animate-spin" />
  }
  if (status === 'error') return <X className="size-3 animate-in zoom-in-75 duration-200" />
  if (status === 'canceled') return <X className="size-3 animate-in zoom-in-75 duration-200" />
  if (status === 'completed') return <Check className="size-3 animate-in zoom-in-75 duration-200" />
  return null
}

export function CompactToolCallHeader({
  model,
  status,
  statusLabel,
  hasError,
  errorTitle,
  elapsed,
  open
}: CompactToolCallHeaderProps): React.JSX.Element {
  const hasLifecycleGlyph =
    status === 'running' ||
    status === 'streaming' ||
    status === 'pending_approval' ||
    status === 'error' ||
    status === 'canceled' ||
    status === 'completed'
  const isShellTool = model.namespace === 'shell'
  const lifecycleGlyph = hasLifecycleGlyph ? <CompactLifecycleGlyph status={status} /> : null
  const toolLabel = model.toolLabel ?? model.primary
  const primaryDetail = model.toolLabel && model.primary !== model.toolLabel ? model.primary : ''
  const detailText = [primaryDetail, model.secondary].filter(Boolean).join(' · ')
  const shouldPulseToolName = status === 'running' || status === 'streaming'
  const isActiveStatus = status === 'running' || status === 'streaming'

  return (
    <div
      className={cn(
        'workspace-tool-header flex min-w-0 items-center gap-1.5 px-1 py-1 transition-colors duration-150',
        compactHeaderStateClassName(status, open, isShellTool),
        'group-hover:text-foreground'
      )}
      title={model.title}
    >
      <span
        className={cn(
          'workspace-tool-header__icon relative flex size-4 shrink-0 items-center justify-center transition-colors',
          compactIconShellClassName(status, isShellTool)
        )}
        aria-hidden="true"
      >
        {lifecycleGlyph ?? (
          <span className="flex size-3.5 items-center justify-center">{model.icon}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        {model.namespace ? (
          <>
            <span className="workspace-tool-header__namespace shrink-0">{model.namespace}</span>
            <span className="workspace-tool-header__separator shrink-0">&gt;</span>
          </>
        ) : null}
        <span
          className={cn(
            'workspace-tool-header__label shrink-0',
            shouldPulseToolName
              ? [
                  'tool-name-live-pulse',
                  status === 'running'
                    ? `tool-name-live-pulse--${isShellTool ? 'shell' : 'running'}`
                    : `tool-name-live-pulse--${isShellTool ? 'shell' : 'streaming'}`
                ]
              : ''
          )}
        >
          {toolLabel}
        </span>
        {detailText ? (
          <span className="workspace-tool-header__detail min-w-0 truncate">{detailText}</span>
        ) : null}
      </span>
      {statusLabel ? (
        <span
          className={cn(
            isActiveStatus
              ? 'workspace-tool-header__status hidden shrink-0 sm:inline-flex'
              : 'workspace-tool-header__status hidden shrink-0 sm:inline-flex',
            !isActiveStatus && compactStatusBadgeClassName(status),
            isActiveStatus && 'tool-name-live-pulse',
            status === 'running' && `tool-name-live-pulse--${isShellTool ? 'shell' : 'running'}`,
            status === 'streaming' && `tool-name-live-pulse--${isShellTool ? 'shell' : 'streaming'}`
          )}
        >
          {statusLabel}
        </span>
      ) : null}
      {model.statusBadge}
      {model.badges.slice(0, 2).map((badge) => (
        <span
          key={badge.label}
          className={cn('hidden shrink-0 md:inline-flex', compactBadgeClassName(badge.tone))}
        >
          {badge.label}
        </span>
      ))}
      {hasError ? (
        <span
          className="workspace-tool-header__error-indicator size-1.5 shrink-0 rounded-full"
          title={errorTitle ?? undefined}
        />
      ) : null}
      {elapsed ? (
        <span className="workspace-tool-header__elapsed shrink-0 tabular-nums">{elapsed}</span>
      ) : null}
      {open ? (
        <ChevronDown className="workspace-tool-header__chevron size-3 shrink-0" />
      ) : (
        <ChevronRight className="workspace-tool-header__chevron size-3 shrink-0" />
      )}
    </div>
  )
}
