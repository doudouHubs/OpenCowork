import { useCallback, useState } from 'react'
import {
  Check,
  ClipboardCopy,
  Eraser,
  ExternalLink,
  ImageDown,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Trash2
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@renderer/components/ui/button'
import { confirm } from '@renderer/components/ui/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { abortSession, clearPendingSessionMessages } from '@renderer/hooks/use-chat-actions'
import { IPC } from '@renderer/lib/ipc/channels'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { openDetachedSessionWindow } from '@renderer/lib/session-window'
import { exportSessionMarkdownFromDb } from '@renderer/lib/utils/export-chat'
import { copySessionAsImageToClipboard } from '@renderer/lib/utils/export-session-image'
import { cn } from '@renderer/lib/utils'
import { useChatStore } from '@renderer/stores/chat-store'
import { useUIStore } from '@renderer/stores/ui-store'
import { toast } from 'sonner'

interface SessionActionMenuProps {
  sessionId: string
  allowOpenInNewWindow?: boolean
  align?: 'start' | 'center' | 'end'
  triggerClassName?: string
}

/**
 * 会话动作只维护一个入口，避免标题栏与正文工具条在功能和禁用状态上逐渐分叉。
 */
export function SessionActionMenu({
  sessionId,
  allowOpenInNewWindow = true,
  align = 'start',
  triggerClassName
}: SessionActionMenuProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const sessionView = useChatStore(
    useShallow((state) => {
      const session = state.sessions.find((item) => item.id === sessionId)
      const project = session?.projectId
        ? (state.projects.find((item) => item.id === session.projectId) ?? null)
        : null

      return {
        title: session?.title ?? null,
        projectId: session?.projectId ?? null,
        workingFolder: session?.workingFolder ?? project?.workingFolder ?? null,
        messageCount: session?.messageCount ?? 0
      }
    })
  )
  const isStreaming = useChatStore((state) => Boolean(state.streamingMessages[sessionId]))
  const updateSessionTitle = useChatStore((state) => state.updateSessionTitle)
  const clearSessionMessages = useChatStore((state) => state.clearSessionMessages)
  const deleteSession = useChatStore((state) => state.deleteSession)
  const conversationPanelFullWidth = useUIStore((state) => state.conversationPanelFullWidth)
  const setConversationPanelFullWidth = useUIStore((state) => state.setConversationPanelFullWidth)
  const [copiedAll, setCopiedAll] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [renameDialogOpen, setRenameDialogOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  const hasProjectFolderAction = Boolean(sessionView.projectId && sessionView.workingFolder)
  const hasTranscriptActions = sessionView.messageCount > 0
  const renameSessionLabel = t('sidebar.renameSession', { defaultValue: 'Rename session' }).replace(
    /[:：]\s*$/,
    ''
  )
  const clearConversationLabel = t('layout.clearConversation', {
    defaultValue: 'Clear conversation'
  })

  const handleOpenWorkingFolder = useCallback(async (): Promise<void> => {
    if (!sessionView.workingFolder) return
    await ipcClient.invoke(IPC.SHELL_OPEN_PATH, sessionView.workingFolder)
  }, [sessionView.workingFolder])

  const handleCopyAll = useCallback(async (): Promise<void> => {
    const session = useChatStore.getState().sessions.find((item) => item.id === sessionId)
    if (!session) return
    await navigator.clipboard.writeText(await exportSessionMarkdownFromDb(session))
    setCopiedAll(true)
    window.setTimeout(() => setCopiedAll(false), 2000)
  }, [sessionId])

  const handleExportImage = useCallback(async (): Promise<void> => {
    setExporting(true)
    try {
      const contentNode = document.querySelector('[data-session-image-transcript]') as HTMLElement | null
      await copySessionAsImageToClipboard({ sessionId, width: contentNode?.clientWidth })
      toast.success(t('layout.imageCopied', { defaultValue: 'Image copied to clipboard' }))
    } catch (error) {
      console.error('Export image failed:', error)
      toast.error(t('layout.exportImageFailed', { defaultValue: 'Export image failed' }), {
        description: String(error)
      })
    } finally {
      setExporting(false)
    }
  }, [sessionId, t])

  const handleOpenInWindow = useCallback(async (): Promise<void> => {
    await openDetachedSessionWindow(sessionId)
  }, [sessionId])

  const handleTogglePanelWidth = useCallback((): void => {
    setConversationPanelFullWidth(!conversationPanelFullWidth)
  }, [conversationPanelFullWidth, setConversationPanelFullWidth])

  const handleOpenRenameDialog = useCallback((): void => {
    setRenameValue(sessionView.title?.trim() ?? '')
    setRenameDialogOpen(true)
  }, [sessionView.title])

  const handleRenameSession = useCallback((): void => {
    const nextTitle = renameValue.trim()
    if (!nextTitle) return
    updateSessionTitle(sessionId, nextTitle)
    setRenameDialogOpen(false)
  }, [renameValue, sessionId, updateSessionTitle])

  const handleClearConversation = useCallback(async (): Promise<void> => {
    if (sessionView.messageCount === 0) return
    const confirmed = await confirm({
      title: t('layout.clearConfirm', { count: sessionView.messageCount }),
      variant: 'destructive'
    })
    if (!confirmed) return
    clearSessionMessages(sessionId)
    toast.success(t('layout.conversationCleared'))
  }, [clearSessionMessages, sessionId, sessionView.messageCount, t])

  const handleDeleteSession = useCallback(async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('layout.deleteConfirm', {
        title: sessionView.title ?? t('sidebar.newChat', { defaultValue: 'New chat' })
      }),
      variant: 'destructive'
    })
    if (!confirmed) return
    abortSession(sessionId)
    clearPendingSessionMessages(sessionId)
    deleteSession(sessionId)
  }, [deleteSession, sessionId, sessionView.title, t])

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('action.more', { ns: 'common', defaultValue: 'More actions' })}
            className={cn(
              'workspace-session-action-menu-trigger titlebar-no-drag inline-flex size-7 shrink-0 items-center justify-center',
              triggerClassName
            )}
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-52">
          {hasProjectFolderAction ? (
            <DropdownMenuItem onClick={() => void handleOpenWorkingFolder()}>
              <ExternalLink className="size-4" />
              {t('layout.openFolder', { defaultValue: 'Open folder' })}
            </DropdownMenuItem>
          ) : null}
          {allowOpenInNewWindow ? (
            <DropdownMenuItem onClick={() => void handleOpenInWindow()}>
              <ExternalLink className="size-4" />
              {t('sidebar.openInNewWindow', { defaultValue: 'Open in new window' })}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={handleOpenRenameDialog}>
            <Pencil className="size-4" />
            {renameSessionLabel}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleTogglePanelWidth}>
            {conversationPanelFullWidth ? (
              <Minimize2 className="size-4" />
            ) : (
              <Maximize2 className="size-4" />
            )}
            {conversationPanelFullWidth
              ? t('layout.useStandardWidth', { defaultValue: 'Use standard width' })
              : t('layout.useFullWidth', { defaultValue: 'Use full width' })}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void handleCopyAll()}
            disabled={isStreaming || !hasTranscriptActions}
          >
            {copiedAll ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />}
            {t('layout.copyAll', { defaultValue: 'Copy conversation' })}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void handleExportImage()}
            disabled={exporting || isStreaming || !hasTranscriptActions}
          >
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <ImageDown className="size-4" />}
            {t('layout.exportImage', { defaultValue: 'Copy as image' })}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void handleClearConversation()}
            disabled={sessionView.messageCount === 0}
          >
            <Eraser className="size-4" />
            {clearConversationLabel}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => void handleDeleteSession()}>
            <Trash2 className="size-4" />
            {t('layout.deleteConversation', { defaultValue: 'Delete conversation' })}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{renameSessionLabel}</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                handleRenameSession()
              }
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameDialogOpen(false)}>
              {t('action.cancel', { ns: 'common' })}
            </Button>
            <Button onClick={handleRenameSession} disabled={!renameValue.trim()}>
              {t('action.save', { ns: 'common' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
