import {
  Download,
  FolderOpen,
  HelpCircle,
  ListChecks,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  SquareTerminal
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@renderer/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useChatStore } from '@renderer/stores/chat-store'
import { useUIStore } from '@renderer/stores/ui-store'
import { cn } from '@renderer/lib/utils'
import { CodexFolderIcon } from './CodexSidebarIcons'
import { PendingInboxPopover } from './PendingInboxPopover'
import { SessionActionMenu } from './SessionActionMenu'
import { WindowControls } from './WindowControls'

interface TitleBarUpdateInfo {
  newVersion: string
  downloading: boolean
  downloadProgress: number | null
  downloaded: boolean
}

interface TitleBarProps {
  updateInfo: TitleBarUpdateInfo | null
  onOpenUpdateDialog: () => void
  title: string
  subtitle?: string | null
  tooltip?: string | null
  showSidebarToggle?: boolean
  showWindowControls?: boolean
  insetForMacTrafficLights?: boolean
}

export function TitleBar({
  updateInfo,
  onOpenUpdateDialog,
  title,
  tooltip = null,
  showSidebarToggle = true,
  showWindowControls = true,
  insetForMacTrafficLights = false
}: TitleBarProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const { t: tCommon } = useTranslation('common')
  const isMac = /Mac/.test(navigator.userAgent)

  const leftSidebarOpen = useUIStore((s) => s.leftSidebarOpen)
  const toggleLeftSidebar = useUIStore((s) => s.toggleLeftSidebar)
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen)
  const toggleRightPanel = useUIStore((s) => s.toggleRightPanel)
  const setRightPanelOpen = useUIStore((s) => s.setRightPanelOpen)
  const rightPanelActiveTabKind = useUIStore(
    (s) => s.rightPanelTabs.find((tab) => tab.id === s.rightPanelActiveTabId)?.kind ?? null
  )
  const openFilesTab = useUIStore((s) => s.openFilesTab)
  const runtimeStatusPanelOpen = useUIStore((s) => s.runtimeStatusPanelOpen)
  const toggleRuntimeStatusPanel = useUIStore((s) => s.toggleRuntimeStatusPanel)
  const setBottomTerminalDockOpen = useUIStore((s) => s.setBottomTerminalDockOpen)
  const chatView = useUIStore((s) => s.chatView)
  const mode = useUIStore((s) => s.mode)
  const settingsPageOpen = useUIStore((s) => s.settingsPageOpen)
  const skillsPageOpen = useUIStore((s) => s.skillsPageOpen)
  const soulsPageOpen = useUIStore((s) => s.soulsPageOpen)
  const resourcesPageOpen = useUIStore((s) => s.resourcesPageOpen)
  const drawPageOpen = useUIStore((s) => s.drawPageOpen)
  const translatePageOpen = useUIStore((s) => s.translatePageOpen)
  const tasksPageOpen = useUIStore((s) => s.tasksPageOpen)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const sessionContext = useChatStore(
    useShallow((state) => {
      const activeSession = state.activeSessionId
        ? state.sessions.find((session) => session.id === state.activeSessionId)
        : null
      const activeSessionProject = activeSession?.projectId
        ? (state.projects.find((project) => project.id === activeSession.projectId) ?? null)
        : null
      const explicitActiveProject = state.activeProjectId
        ? (state.projects.find((project) => project.id === state.activeProjectId) ?? null)
        : null
      const fallbackHomeProject =
        explicitActiveProject ??
        state.projects.find((project) => !project.pluginId) ??
        state.projects[0] ??
        null
      const currentProject =
        chatView === 'session'
          ? activeSessionProject
          : chatView === 'project' || (chatView === 'home' && mode !== 'chat')
            ? fallbackHomeProject
            : null

      return {
        sessionTitle: activeSession?.title ?? null,
        sessionProjectName: activeSessionProject?.name ?? null,
        sessionProjectId: activeSession?.projectId ?? null,
        sessionWorkingFolder:
          activeSession?.workingFolder ?? activeSessionProject?.workingFolder ?? null,
        terminalProjectId: currentProject?.id ?? null,
        terminalProjectName: currentProject?.name ?? null,
        terminalWorkingFolder:
          chatView === 'session'
            ? (activeSession?.workingFolder ?? activeSessionProject?.workingFolder ?? null)
            : (currentProject?.workingFolder ?? null),
        terminalSshConnectionId:
          chatView === 'session'
            ? (activeSession?.sshConnectionId ?? activeSessionProject?.sshConnectionId ?? null)
            : (currentProject?.sshConnectionId ?? null)
      }
    })
  )
  const terminalDockOpen = useUIStore((s) =>
    sessionContext.terminalProjectId
      ? Boolean(s.bottomTerminalDockOpenByProjectId[sessionContext.terminalProjectId])
      : false
  )

  const chatSurfaceActive =
    !settingsPageOpen &&
    !skillsPageOpen &&
    !soulsPageOpen &&
    !resourcesPageOpen &&
    !drawPageOpen &&
    !translatePageOpen &&
    !tasksPageOpen
  const isHomeSurface = chatSurfaceActive && chatView === 'home'
  const showInspectorToggle = chatSurfaceActive && chatView === 'session'
  const showSessionHeaderContext =
    chatSurfaceActive && chatView === 'session' && activeSessionId !== null
  const showRuntimeStatusToggle = chatSurfaceActive && chatView === 'session'
  const showFileManagerToggle =
    chatSurfaceActive && chatView === 'session' && Boolean(sessionContext.sessionProjectId)
  const canOpenFileManager = Boolean(sessionContext.sessionWorkingFolder)
  const fileManagerOpen = rightPanelOpen && rightPanelActiveTabKind === 'files'
  const showProjectTerminalToggle =
    chatSurfaceActive &&
    Boolean(sessionContext.terminalProjectId) &&
    (chatView === 'project' || chatView === 'session' || (chatView === 'home' && mode !== 'chat'))
  const canOpenProjectTerminal = Boolean(
    sessionContext.terminalWorkingFolder || sessionContext.terminalSshConnectionId
  )
  const showProjectToolGroup =
    showRuntimeStatusToggle ||
    showProjectTerminalToggle ||
    showFileManagerToggle ||
    showInspectorToggle
  const projectToolButtonClass =
    'workspace-titlebar-toolbutton titlebar-no-drag inline-flex size-[30px] items-center justify-center rounded-[11px] transition-all'

  const handleToggleProjectTerminal = async (): Promise<void> => {
    if (!sessionContext.terminalProjectId || !canOpenProjectTerminal) return

    const nextOpen = !terminalDockOpen
    setBottomTerminalDockOpen(sessionContext.terminalProjectId, nextOpen)
  }

  return (
    <header
      className={cn(
        'workspace-titlebar-surface workspace-main-titlebar titlebar-drag relative flex h-12 w-full shrink-0 items-center gap-3 overflow-hidden px-3',
        isHomeSurface && 'workspace-main-titlebar--home',
        isMac && insetForMacTrafficLights ? 'pl-[104px]' : '',
        !isMac && showWindowControls ? 'pr-[132px]' : ''
      )}
      style={{
        paddingRight: isMac || !showWindowControls ? undefined : 'calc(132px + 0.75rem)'
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {showSidebarToggle ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="workspace-titlebar-action titlebar-no-drag size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                onClick={toggleLeftSidebar}
              >
                {leftSidebarOpen ? (
                  <PanelLeftClose className="size-4" />
                ) : (
                  <PanelLeftOpen className="size-4" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('commandPalette.toggleSidebar')}</TooltipContent>
          </Tooltip>
        ) : null}

        <div className="min-w-0 flex-1">
          {showSessionHeaderContext && activeSessionId ? (
            <div className="workspace-session-titlebar-context flex min-w-0 items-center">
              {sessionContext.sessionProjectName ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CodexFolderIcon className="workspace-session-titlebar-context-icon shrink-0" />
                      <span className="workspace-session-titlebar-context-label truncate">
                        {sessionContext.sessionProjectName}
                      </span>
                    </div>
                  </TooltipTrigger>
                  {sessionContext.sessionWorkingFolder ? (
                    <TooltipContent>{sessionContext.sessionWorkingFolder}</TooltipContent>
                  ) : null}
                </Tooltip>
              ) : (
                <span className="workspace-session-titlebar-context-label truncate">
                  {sessionContext.sessionTitle ?? t('sidebar.newChat', { defaultValue: 'New chat' })}
                </span>
              )}
              <SessionActionMenu
                sessionId={activeSessionId}
                triggerClassName="workspace-session-titlebar-menu"
              />
            </div>
          ) : title ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex min-w-0 items-center gap-2">
                  <div className="type-title-4 truncate text-foreground/92">{title}</div>
                </div>
              </TooltipTrigger>
              {tooltip ? <TooltipContent>{tooltip}</TooltipContent> : null}
            </Tooltip>
          ) : null}
        </div>
      </div>

      <div className="flex min-w-0 shrink items-center justify-end gap-1 overflow-hidden pr-1">
        {!import.meta.env.DEV && updateInfo && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="titlebar-no-drag h-6 w-6 shrink-0 border-amber-500/30 bg-amber-500/10 text-amber-600 hover:bg-amber-500/15 dark:text-amber-400"
                onClick={onOpenUpdateDialog}
              >
                {updateInfo.downloading ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Download className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {updateInfo.downloading
                ? typeof updateInfo.downloadProgress === 'number'
                  ? tCommon('app.update.downloadingProgress', {
                      progress: Math.round(updateInfo.downloadProgress)
                    })
                  : tCommon('app.update.downloading')
                : updateInfo.downloaded
                  ? `${tCommon('app.update.readyShort', { version: updateInfo.newVersion })}`
                  : `${tCommon('app.update.buttonLabel', { version: updateInfo.newVersion })}`}
            </TooltipContent>
          </Tooltip>
        )}

        <PendingInboxPopover />

        {showProjectToolGroup && (
          <div className="titlebar-no-drag flex items-center gap-1">
            {showRuntimeStatusToggle && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={runtimeStatusPanelOpen}
                    data-active={runtimeStatusPanelOpen ? 'true' : 'false'}
                    className={projectToolButtonClass}
                    onClick={toggleRuntimeStatusPanel}
                  >
                    <ListChecks className="size-[14px]" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {runtimeStatusPanelOpen
                    ? t('topbar.closeRuntimeStatus')
                    : t('topbar.openRuntimeStatus')}
                </TooltipContent>
              </Tooltip>
            )}

            {showProjectTerminalToggle && sessionContext.terminalProjectId && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={terminalDockOpen}
                    data-active={terminalDockOpen ? 'true' : 'false'}
                    aria-disabled={!canOpenProjectTerminal}
                    className={cn(
                      projectToolButtonClass,
                      !canOpenProjectTerminal &&
                        'cursor-not-allowed opacity-40 hover:bg-transparent'
                    )}
                    onClick={() => {
                      void handleToggleProjectTerminal()
                    }}
                  >
                    <SquareTerminal className="size-[14px]" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {canOpenProjectTerminal
                    ? terminalDockOpen
                      ? t('topbar.closeProjectTerminal')
                      : t('topbar.openProjectTerminal')
                    : t('topbar.projectTerminalUnavailable')}
                </TooltipContent>
              </Tooltip>
            )}

            {showFileManagerToggle && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={fileManagerOpen}
                    data-active={fileManagerOpen ? 'true' : 'false'}
                    aria-disabled={!canOpenFileManager}
                    className={cn(
                      projectToolButtonClass,
                      !canOpenFileManager && 'cursor-not-allowed opacity-40 hover:bg-transparent'
                    )}
                    onClick={() => {
                      if (!canOpenFileManager) return
                      if (fileManagerOpen) {
                        setRightPanelOpen(false)
                        return
                      }
                      openFilesTab('files', activeSessionId, sessionContext.sessionProjectId)
                    }}
                  >
                    <FolderOpen className="size-[14px]" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {canOpenFileManager
                    ? fileManagerOpen
                      ? t('topbar.closeFileManager')
                      : t('topbar.openFileManager')
                    : t('topbar.fileManagerUnavailable')}
                </TooltipContent>
              </Tooltip>
            )}

            {showInspectorToggle && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={rightPanelOpen}
                    data-active={rightPanelOpen ? 'true' : 'false'}
                    className={projectToolButtonClass}
                    onClick={toggleRightPanel}
                  >
                    {rightPanelOpen ? (
                      <PanelRightClose className="size-[14px]" />
                    ) : (
                      <PanelRightOpen className="size-[14px]" />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {rightPanelOpen ? t('topbar.closeInspector') : t('topbar.openInspector')}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="workspace-titlebar-action titlebar-no-drag inline-flex size-7 items-center justify-center rounded-md transition-all"
              onClick={() => useUIStore.getState().setConversationGuideOpen(true)}
            >
              <HelpCircle className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('topbar.help')}</TooltipContent>
        </Tooltip>
      </div>

      {!isMac && showWindowControls && (
        <div className="absolute right-0 top-0 z-10">
          <WindowControls />
        </div>
      )}
    </header>
  )
}
