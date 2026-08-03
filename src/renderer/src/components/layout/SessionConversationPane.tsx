import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { MessageList } from '@renderer/components/chat/MessageList'
import { ImageEditDialog } from '@renderer/components/chat/ImageEditDialog'
import { InputArea } from '@renderer/components/chat/InputArea'
import { ProjectTerminalDock } from '@renderer/components/terminal/ProjectTerminalDock'
import { WorkingFolderSelectorDialog } from '@renderer/components/chat/WorkingFolderSelectorDialog'
import { RuntimeStatusPanel } from './RuntimeStatusPanel'
import { SessionActionMenu } from './SessionActionMenu'
import { useChatActions } from '@renderer/hooks/use-chat-actions'
import { cn } from '@renderer/lib/utils'
import { useChatStore } from '@renderer/stores/chat-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useUIStore } from '@renderer/stores/ui-store'

interface SessionConversationPaneProps {
  sessionId?: string | null
  allowOpenInNewWindow?: boolean
  windowHeaderOwnsTitle?: boolean
}

const TERMINAL_DOCK_TRANSITION = {
  duration: 0.24,
  ease: [0.22, 1, 0.36, 1] as const
}

// Dock the runtime status panel (320px) only when the remaining conversation
// area keeps a comfortable reading width; below this the panel floats instead.
const RUNTIME_STATUS_DOCK_MIN_PANE_WIDTH = 960

export function SessionConversationPane({
  sessionId,
  allowOpenInNewWindow = true,
  windowHeaderOwnsTitle = false
}: SessionConversationPaneProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const resolvedSessionId = useChatStore((state) => sessionId ?? state.activeSessionId)
  const sessionView = useChatStore(
    useShallow((state) => {
      const targetSessionId = sessionId ?? state.activeSessionId
      const currentSession = targetSessionId
        ? state.sessions.find((item) => item.id === targetSessionId)
        : undefined
      const currentProject = currentSession?.projectId
        ? state.projects.find((item) => item.id === currentSession.projectId)
        : undefined

      return {
        sessionId: targetSessionId,
        title: currentSession?.title ?? null,
        projectId: currentSession?.projectId ?? null,
        projectName: currentProject?.name ?? null,
        workingFolder: currentSession?.workingFolder ?? currentProject?.workingFolder,
        sshConnectionId: currentSession?.sshConnectionId ?? currentProject?.sshConnectionId ?? null,
        messageCount: currentSession?.messageCount ?? 0
      }
    })
  )
  const terminalDockOpen = useUIStore((state) =>
    sessionView.projectId
      ? Boolean(state.bottomTerminalDockOpenByProjectId[sessionView.projectId])
      : false
  )
  const conversationPanelFullWidth = useUIStore((state) => state.conversationPanelFullWidth)
  const isStreaming = useChatStore((state) =>
    resolvedSessionId ? Boolean(state.streamingMessages[resolvedSessionId]) : false
  )
  const animationsEnabled = useSettingsStore((state) => state.animationsEnabled)
  const {
    sendMessage,
    stopStreaming,
    continueLastToolExecution,
    retryLastMessage,
    editAndResend,
    deleteMessage,
    manualCompressContext
  } = useChatActions()
  const paneRef = useRef<HTMLDivElement | null>(null)
  const [runtimeStatusDocked, setRuntimeStatusDocked] = useState(false)
  useEffect(() => {
    const node = paneRef.current
    if (!node) return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      setRuntimeStatusDocked(width >= RUNTIME_STATUS_DOCK_MIN_PANE_WIDTH)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const [folderDialogOpen, setFolderDialogOpen] = useState(false)
  const [terminalDockFullscreen, setTerminalDockFullscreen] = useState(false)

  const compactSessionHeader = sessionView.messageCount === 0
  const showTerminalDock = Boolean(
    sessionView.projectId &&
    terminalDockOpen &&
    (sessionView.workingFolder || sessionView.sshConnectionId)
  )

  useEffect(() => {
    if (!showTerminalDock && terminalDockFullscreen) {
      setTerminalDockFullscreen(false)
    }
  }, [showTerminalDock, terminalDockFullscreen])

  useEffect(() => {
    setTerminalDockFullscreen(false)
  }, [sessionView.projectId])

  const updateSessionProjectDirectory = useCallback(
    async (patch: Partial<{ workingFolder: string | null; sshConnectionId: string | null }>) => {
      const projectId = sessionView.projectId
      if (!projectId) return
      useChatStore.getState().updateProjectDirectory(projectId, patch)
    },
    [sessionView.projectId]
  )

  const conversationRoot = useMemo(() => resolvedSessionId ?? 'empty', [resolvedSessionId])
  const showInlineSessionTitle = !windowHeaderOwnsTitle
  const terminalDockNode = showTerminalDock ? (
    <ProjectTerminalDock
      projectId={sessionView.projectId!}
      projectName={sessionView.projectName}
      workingFolder={sessionView.workingFolder ?? null}
      sshConnectionId={sessionView.sshConnectionId}
      fullscreen={terminalDockFullscreen}
      onFullscreenChange={setTerminalDockFullscreen}
    />
  ) : null

  if (!resolvedSessionId) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        {t('sidebar.newChat', { defaultValue: 'New chat' })}
      </div>
    )
  }

  return (
    <div
      ref={paneRef}
      className="workspace-conversation-pane relative flex min-w-0 flex-1 bg-background"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        {showInlineSessionTitle ? (
          <div
            className={cn(
              'workspace-session-toolbar flex shrink-0 items-center gap-3 px-4 pt-3',
              compactSessionHeader ? 'pb-1' : 'pb-2'
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <div
                  className={cn(
                    'workspace-session-title min-w-0 flex-1 truncate text-foreground',
                    compactSessionHeader ? 'text-[13px] font-medium' : 'text-[14px] font-medium'
                  )}
                >
                  {sessionView.title ?? t('sidebar.newChat', { defaultValue: 'New chat' })}
                </div>
                {sessionView.projectId ? (
                  <div className="flex min-w-0 max-w-[38%] shrink items-center gap-1.5 text-[11px] text-muted-foreground/65">
                    <span className="shrink-0 text-muted-foreground/35">/</span>
                    {sessionView.workingFolder ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="truncate cursor-default">
                            {sessionView.projectName ??
                              t('sidebar.projects', { defaultValue: 'Project' })}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{sessionView.workingFolder}</TooltipContent>
                      </Tooltip>
                    ) : (
                      <span className="truncate">
                        {sessionView.projectName ??
                          t('sidebar.projects', { defaultValue: 'Project' })}
                      </span>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            {!terminalDockFullscreen ? (
              <SessionActionMenu
                sessionId={resolvedSessionId}
                allowOpenInNewWindow={allowOpenInNewWindow}
                align="end"
                triggerClassName="workspace-session-inline-menu"
              />
            ) : null}
          </div>
        ) : null}

        <div key={conversationRoot} className="flex min-h-0 flex-1 flex-col">
          {!terminalDockFullscreen ? (
            <>
              <MessageList
                sessionId={resolvedSessionId}
                fullWidth={conversationPanelFullWidth}
                onRetry={retryLastMessage}
                onContinue={continueLastToolExecution}
                onEditUserMessage={editAndResend}
                onDeleteMessage={deleteMessage}
              />
              <InputArea
                sessionId={resolvedSessionId}
                onSend={(text, images, options) =>
                  void sendMessage(
                    text,
                    images,
                    undefined,
                    resolvedSessionId,
                    undefined,
                    undefined,
                    {
                      ...options,
                      clearCompletedTasksOnTurnStart: true
                    }
                  )
                }
                onStop={stopStreaming}
                onSelectFolder={sessionView.projectId ? () => setFolderDialogOpen(true) : undefined}
                workingFolder={sessionView.workingFolder}
                hideWorkingFolderIndicator
                hideWorkingFolderPicker
                onCompressContext={manualCompressContext}
                isStreaming={isStreaming}
                fullWidth={conversationPanelFullWidth}
              />
            </>
          ) : null}
          {animationsEnabled && !terminalDockFullscreen ? (
            <AnimatePresence initial={false}>
              {terminalDockNode ? (
                <motion.div
                  key={`terminal-dock-${sessionView.projectId}`}
                  initial={{ height: 0, opacity: 0, y: 12 }}
                  animate={{ height: 'auto', opacity: 1, y: 0 }}
                  exit={{ height: 0, opacity: 0, y: 12 }}
                  transition={{
                    height: TERMINAL_DOCK_TRANSITION,
                    y: TERMINAL_DOCK_TRANSITION,
                    opacity: { duration: 0.16, ease: 'easeOut' }
                  }}
                  className="min-h-0 shrink-0 overflow-hidden"
                  style={{ willChange: 'height, opacity, transform' }}
                >
                  {terminalDockNode}
                </motion.div>
              ) : null}
            </AnimatePresence>
          ) : terminalDockNode ? (
            <div
              className={cn(
                'min-h-0 overflow-hidden',
                terminalDockFullscreen ? 'flex flex-1 flex-col' : 'shrink-0'
              )}
            >
              {terminalDockNode}
            </div>
          ) : null}
        </div>
      </div>

      <RuntimeStatusPanel sessionId={resolvedSessionId} docked={runtimeStatusDocked} />

      {sessionView.projectId ? (
        <WorkingFolderSelectorDialog
          open={folderDialogOpen}
          onOpenChange={setFolderDialogOpen}
          workingFolder={sessionView.workingFolder}
          sshConnectionId={sessionView.sshConnectionId}
          onSelectLocalFolder={(folderPath) =>
            updateSessionProjectDirectory({
              workingFolder: folderPath,
              sshConnectionId: null
            })
          }
          onSelectSshFolder={(folderPath, connectionId) =>
            updateSessionProjectDirectory({
              workingFolder: folderPath,
              sshConnectionId: connectionId
            })
          }
        />
      ) : null}
      <ImageEditDialog sessionId={resolvedSessionId} />
    </div>
  )
}
