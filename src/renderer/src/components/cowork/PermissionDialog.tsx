import { useEffect, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { useSettingsStore } from '@renderer/stores/settings-store'
import {
  createPermissionRuleId,
  isCommandRuleTool,
  suggestBashRulePattern,
  validatePermissionRulePattern,
  type PermissionRuleMode
} from '../../../../shared/permission-policy'
import {
  ShieldAlert,
  FileEdit,
  Terminal,
  FolderOpen,
  Trash2,
  FileSearch,
  Search,
  ListChecks,
  Eye,
  MessageCircle,
  AtSign,
  Bell,
  Table,
  Loader2
} from 'lucide-react'
import { useChatStore } from '@renderer/stores/chat-store'
import type { ToolCallState } from '@renderer/lib/agent/types'

const toolMeta: Record<
  string,
  { icon: React.ReactNode; label: string; risk: 'low' | 'medium' | 'high' }
> = {
  Read: { icon: <Eye className="size-4 text-muted-foreground" />, label: 'Read File', risk: 'low' },
  Write: {
    icon: <FileEdit className="size-4 text-blue-500" />,
    label: 'Write File',
    risk: 'medium'
  },
  Edit: {
    icon: <FileEdit className="size-4 text-amber-500" />,
    label: 'Edit File',
    risk: 'medium'
  },
  Bash: {
    icon: <Terminal className="size-4 text-red-500" />,
    label: 'Shell Command',
    risk: 'high'
  },
  PowerShell: {
    icon: <Terminal className="size-4 text-red-500" />,
    label: 'PowerShell Command',
    risk: 'high'
  },
  LS: {
    icon: <FolderOpen className="size-4 text-muted-foreground" />,
    label: 'List Directory',
    risk: 'low'
  },
  Glob: {
    icon: <FileSearch className="size-4 text-muted-foreground" />,
    label: 'Find Files',
    risk: 'low'
  },
  Grep: {
    icon: <Search className="size-4 text-muted-foreground" />,
    label: 'Search in Files',
    risk: 'low'
  },
  TaskCreate: {
    icon: <ListChecks className="size-4 text-blue-500" />,
    label: 'Create Task',
    risk: 'low'
  },
  TaskGet: {
    icon: <ListChecks className="size-4 text-muted-foreground" />,
    label: 'Get Task',
    risk: 'low'
  },
  TaskUpdate: {
    icon: <ListChecks className="size-4 text-blue-500" />,
    label: 'Update Task',
    risk: 'low'
  },
  TaskList: {
    icon: <ListChecks className="size-4 text-muted-foreground" />,
    label: 'List Tasks',
    risk: 'low'
  },
  Delete: { icon: <Trash2 className="size-4 text-destructive" />, label: 'Delete', risk: 'high' },
  PluginSendMessage: {
    icon: <MessageCircle className="size-4 text-amber-500" />,
    label: 'Send Plugin Message',
    risk: 'medium'
  },
  PluginReplyMessage: {
    icon: <MessageCircle className="size-4 text-amber-500" />,
    label: 'Reply via Plugin',
    risk: 'medium'
  },
  PluginGetGroupMessages: {
    icon: <MessageCircle className="size-4 text-muted-foreground" />,
    label: 'Read Group Messages',
    risk: 'low'
  },
  PluginGetCurrentChatMessages: {
    icon: <MessageCircle className="size-4 text-muted-foreground" />,
    label: 'Read Current Chat',
    risk: 'low'
  },
  FeishuSendImage: {
    icon: <MessageCircle className="size-4 text-amber-500" />,
    label: 'Send Feishu Image',
    risk: 'medium'
  },
  FeishuSendFile: {
    icon: <MessageCircle className="size-4 text-amber-500" />,
    label: 'Send Feishu File',
    risk: 'medium'
  },
  FeishuListChatMembers: {
    icon: <MessageCircle className="size-4 text-muted-foreground" />,
    label: 'List Feishu Members',
    risk: 'low'
  },
  FeishuAtMember: {
    icon: <AtSign className="size-4 text-amber-500" />,
    label: 'Mention Feishu Member',
    risk: 'medium'
  },
  FeishuSendUrgent: {
    icon: <Bell className="size-4 text-red-500" />,
    label: 'Send Urgent Push',
    risk: 'high'
  },
  FeishuBitableListApps: {
    icon: <Table className="size-4 text-muted-foreground" />,
    label: 'List Bitable Apps',
    risk: 'low'
  },
  FeishuBitableListTables: {
    icon: <Table className="size-4 text-muted-foreground" />,
    label: 'List Bitable Tables',
    risk: 'low'
  },
  FeishuBitableListFields: {
    icon: <Table className="size-4 text-muted-foreground" />,
    label: 'List Bitable Fields',
    risk: 'low'
  },
  FeishuBitableGetRecords: {
    icon: <Table className="size-4 text-muted-foreground" />,
    label: 'Get Bitable Records',
    risk: 'low'
  },
  FeishuBitableCreateRecords: {
    icon: <Table className="size-4 text-amber-500" />,
    label: 'Create Bitable Records',
    risk: 'medium'
  },
  FeishuBitableUpdateRecords: {
    icon: <Table className="size-4 text-amber-500" />,
    label: 'Update Bitable Records',
    risk: 'medium'
  },
  FeishuBitableDeleteRecords: {
    icon: <Table className="size-4 text-red-500" />,
    label: 'Delete Bitable Records',
    risk: 'high'
  }
}

function formatToolSummary(name: string, input: Record<string, unknown>): string | null {
  if (name === 'Bash' || name === 'Shell' || name === 'PowerShell')
    return String(input.command ?? '')
  if (name === 'Write') return `Create/overwrite: ${input.file_path ?? input.path ?? ''}`
  if (name === 'Edit') return `Edit: ${input.file_path ?? input.path ?? ''}`
  if (name === 'Read') return `Read: ${input.file_path ?? input.path ?? ''}`
  if (name === 'Glob') return `Pattern: ${input.pattern ?? ''} in ${input.path ?? '.'}`
  if (name === 'Grep') return `Search: "${input.pattern ?? ''}" in ${input.path ?? '.'}`
  if (name === 'LS') return `List: ${input.path ?? '.'}`
  if (name === 'Delete') return `Delete: ${input.file_path ?? input.path ?? ''}`
  if (name === 'TaskCreate') return `Create task: ${input.title ?? input.subject ?? ''}`
  if (name === 'TaskGet') return `Get task: #${input.taskId ?? ''}`
  if (name === 'TaskUpdate')
    return `Update task: #${input.taskId ?? ''}${input.status ? ` → ${input.status}` : ''}`
  if (name === 'TaskList') return `List all tasks`
  if (name === 'Task') return `[${input.subagent_type ?? '?'}] ${input.description ?? ''}`
  return null
}

interface PermissionDialogProps {
  toolCall: ToolCallState | null
  onAllow: () => void
  onDeny: () => void
}

export function PermissionDialog({
  toolCall,
  onAllow,
  onDeny
}: PermissionDialogProps): React.JSX.Element {
  const { t } = useTranslation('chat')
  const permissionPolicy = useSettingsStore((s) => s.permissionPolicy)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [ruleEditorOpen, setRuleEditorOpen] = useState(false)
  const [rulePattern, setRulePattern] = useState('')
  const [ruleMode, setRuleMode] = useState<PermissionRuleMode>('wildcard')
  const [resolvingAction, setResolvingAction] = useState<'allow' | 'deny' | null>(null)

  useEffect(() => {
    setRuleEditorOpen(false)
    setRulePattern('')
    setRuleMode('wildcard')
    setResolvingAction(null)
  }, [toolCall?.id])

  const isShellTool = !!toolCall && isCommandRuleTool(toolCall.name)
  const shellCommand = isShellTool ? String(toolCall.input.command ?? '') : ''
  const ruleError = ruleEditorOpen
    ? validatePermissionRulePattern({ pattern: rulePattern, mode: ruleMode })
    : null
  const isResolving = resolvingAction !== null

  const handleAllow = useCallback((): void => {
    if (!toolCall || isResolving) return
    setResolvingAction('allow')
    onAllow()
  }, [isResolving, onAllow, toolCall])

  const handleDeny = useCallback((): void => {
    if (!toolCall || isResolving) return
    setResolvingAction('deny')
    onDeny()
  }, [isResolving, onDeny, toolCall])

  const handleAllowAndWhitelist = (): void => {
    if (!toolCall) return
    if (isShellTool) {
      setRulePattern(suggestBashRulePattern(shellCommand))
      setRuleMode('wildcard')
      setRuleEditorOpen(true)
      return
    }
    if (!permissionPolicy.whitelistedTools.includes(toolCall.name)) {
      updateSettings({
        permissionPolicy: {
          ...permissionPolicy,
          whitelistedTools: [...permissionPolicy.whitelistedTools, toolCall.name]
        }
      })
    }
    toast.success(t('permission.whitelistAddedTool', { tool: toolCall.name }))
    handleAllow()
  }

  const handleSaveRuleAndAllow = (): void => {
    const pattern = rulePattern.trim()
    if (!pattern || ruleError) return
    const exists = permissionPolicy.bashAllowRules.some(
      (rule) => rule.pattern === pattern && rule.mode === ruleMode
    )
    if (!exists) {
      updateSettings({
        permissionPolicy: {
          ...permissionPolicy,
          bashAllowRules: [
            ...permissionPolicy.bashAllowRules,
            { id: createPermissionRuleId(), pattern, mode: ruleMode, enabled: true }
          ]
        }
      })
    }
    toast.success(t('permission.whitelistAddedRule', { pattern }))
    handleAllow()
  }

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!toolCall) return
      // Ignore IME composition keystrokes (keyCode 229 covers the first keydown
      // of a composition, before isComposing turns true) and keys typed into
      // editable fields, so y/n shortcuts cannot hijack normal typing.
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      const target = e.target
      if (target instanceof HTMLElement) {
        const tagName = target.tagName.toLowerCase()
        if (tagName === 'textarea' || tagName === 'input' || target.isContentEditable) return
      }
      // While the whitelist rule editor is open, Y/N must not resolve the dialog.
      if (ruleEditorOpen) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setRuleEditorOpen(false)
        }
        return
      }
      if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault()
        handleAllow()
      }
      if (e.key === 'n' || e.key === 'N' || e.key === 'Escape') {
        e.preventDefault()
        handleDeny()
      }
    },
    [handleAllow, handleDeny, ruleEditorOpen, toolCall]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  const meta = toolCall ? toolMeta[toolCall.name] : null
  const summary = toolCall ? formatToolSummary(toolCall.name, toolCall.input) : null
  const riskColor =
    meta?.risk === 'high'
      ? 'text-red-500'
      : meta?.risk === 'medium'
        ? 'text-amber-500'
        : 'text-muted-foreground'
  const workingFolder = useChatStore((s) => {
    const id = s.activeSessionId
    return id ? s.sessions.find((sess) => sess.id === id)?.workingFolder : undefined
  })

  return (
    <AlertDialog open={!!toolCall}>
      <AlertDialogContent className="workspace-permission-dialog max-w-md gap-0 overflow-hidden p-0">
        <AlertDialogHeader className="workspace-permission-dialog__header block">
          <AlertDialogTitle className="workspace-permission-dialog__title flex items-center gap-2 text-left">
            <ShieldAlert
              className={`workspace-permission-dialog__title-icon size-4 ${riskColor}`}
            />
            {t('permission.title')}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="workspace-permission-dialog__body space-y-3">
              <div className="workspace-permission-dialog__tool-row flex items-center gap-2">
                {meta?.icon ?? (
                  <ShieldAlert className="workspace-permission-dialog__tool-icon size-4" />
                )}
                <span className="workspace-permission-dialog__tool-label">
                  {meta?.label ?? toolCall?.name}
                </span>
                <Badge variant="outline" className="workspace-permission-dialog__tool-name">
                  {toolCall?.name}
                </Badge>
                {meta && (
                  <Badge
                    variant={meta.risk === 'high' ? 'destructive' : 'secondary'}
                    className="workspace-permission-dialog__risk"
                  >
                    {meta.risk === 'high'
                      ? t('permission.dangerous')
                      : meta.risk === 'medium'
                        ? t('permission.caution')
                        : t('permission.safe')}
                  </Badge>
                )}
              </div>
              {summary && (
                <pre className="workspace-permission-dialog__summary max-h-48 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words">
                  {summary}
                </pre>
              )}
              {ruleEditorOpen && isShellTool && (
                <div className="workspace-permission-dialog__rule-editor space-y-2">
                  <p className="workspace-permission-dialog__section-title">
                    {t('permission.whitelistEditorTitle')}
                  </p>
                  <Input
                    value={rulePattern}
                    autoFocus
                    className={`workspace-permission-dialog__rule-input ${
                      ruleError ? 'border-red-500 focus-visible:ring-red-500' : ''
                    }`}
                    onChange={(event) => setRulePattern(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') handleSaveRuleAndAllow()
                    }}
                  />
                  <div className="flex items-center gap-1">
                    <Button
                      variant={ruleMode === 'wildcard' ? 'secondary' : 'ghost'}
                      size="sm"
                      className="workspace-permission-dialog__rule-mode"
                      onClick={() => setRuleMode('wildcard')}
                    >
                      {t('permission.whitelistModeWildcard')}
                    </Button>
                    <Button
                      variant={ruleMode === 'regex' ? 'secondary' : 'ghost'}
                      size="sm"
                      className="workspace-permission-dialog__rule-mode"
                      onClick={() => setRuleMode('regex')}
                    >
                      {t('permission.whitelistModeRegex')}
                    </Button>
                  </div>
                  {ruleError && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      {t('permission.whitelistInvalidPattern', { error: ruleError })}
                    </p>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="workspace-permission-dialog__rule-action"
                      onClick={() => setRuleEditorOpen(false)}
                    >
                      {t('action.cancel', { ns: 'common' })}
                    </Button>
                    <Button
                      size="sm"
                      className="workspace-permission-dialog__rule-action"
                      disabled={!rulePattern.trim() || !!ruleError}
                      onClick={handleSaveRuleAndAllow}
                    >
                      {t('permission.whitelistSave')}
                    </Button>
                  </div>
                </div>
              )}
              {workingFolder &&
                [
                  'Bash',
                  'Shell',
                  'PowerShell',
                  'Write',
                  'Edit',
                  'Delete',
                  'LS',
                  'Glob',
                  'Grep'
                ].includes(toolCall?.name ?? '') && (
                  <div className="workspace-permission-dialog__folder flex items-center gap-1.5">
                    <FolderOpen className="size-3 shrink-0" />
                    <span className="truncate">{workingFolder}</span>
                  </div>
                )}
              {toolCall && (
                <details className="group">
                  <summary className="workspace-permission-dialog__details-toggle cursor-pointer transition-colors">
                    {t('permission.showFullInput')}
                  </summary>
                  <pre className="workspace-permission-dialog__details mt-1 max-h-40 max-w-full overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words">
                    {JSON.stringify(toolCall.input, null, 2)}
                  </pre>
                </details>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="workspace-permission-dialog__footer">
          <p className="workspace-permission-dialog__shortcut-hint">
            {t('permission.rememberTool')} · <kbd>Ctrl+Shift+A</kbd>{' '}
            {t('permission.autoApproveAll')}
          </p>
          <div className="workspace-permission-dialog__actions">
            {permissionPolicy.enabled && !ruleEditorOpen && (
              <Button
                variant="outline"
                size="sm"
                className="workspace-permission-dialog__action workspace-permission-dialog__action--scope"
                disabled={isResolving}
                onClick={handleAllowAndWhitelist}
              >
                {t('permission.allowWhitelist')}
              </Button>
            )}
            <div className="workspace-permission-dialog__primary-actions">
              <AlertDialogCancel
                size="sm"
                className="workspace-permission-dialog__action"
                disabled={isResolving}
                onClick={handleDeny}
              >
                {resolvingAction === 'deny' ? (
                  <Loader2
                    className="size-3 animate-spin"
                    aria-label={t('action.deny', { ns: 'common' })}
                  />
                ) : (
                  <>
                    {t('action.deny', { ns: 'common' })} <kbd>N</kbd>
                  </>
                )}
              </AlertDialogCancel>
              <AlertDialogAction
                size="sm"
                className="workspace-permission-dialog__action workspace-permission-dialog__action--approve"
                disabled={isResolving}
                onClick={handleAllow}
              >
                {resolvingAction === 'allow' ? (
                  <Loader2
                    className="size-3 animate-spin"
                    aria-label={t('action.allow', { ns: 'common' })}
                  />
                ) : (
                  <>
                    {t('action.allow', { ns: 'common' })} <kbd>Y</kbd>
                  </>
                )}
              </AlertDialogAction>
            </div>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
