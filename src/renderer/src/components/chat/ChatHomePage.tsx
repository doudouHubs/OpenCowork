import * as React from 'react'
import { Bug, Hammer, ScanSearch, Telescope } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { InputArea } from '@renderer/components/chat/InputArea'
import { ProjectTerminalDock } from '@renderer/components/terminal/ProjectTerminalDock'
import { WorkingFolderSelectorDialog } from './WorkingFolderSelectorDialog'
import { useUIStore } from '@renderer/stores/ui-store'
import { useChatStore, type Project } from '@renderer/stores/chat-store'
import { useChatActions, type SendMessageOptions } from '@renderer/hooks/use-chat-actions'
import type { ImageAttachment } from '@renderer/lib/image-attachments'
import { ensureDefaultChatWorkingFolder } from '@renderer/lib/chat-working-folder'
import {
  NewSessionProjectSelector,
  type NewSessionProjectOption
} from './NewSessionProjectSelector'

type HomeProjectSnapshot = NewSessionProjectOption

const STARTUP_LOGO_URL = './startup-logo.png'

function toHomeProjectSnapshot(project: Project): HomeProjectSnapshot {
  return {
    id: project.id,
    name: project.name,
    pluginId: project.pluginId,
    workingFolder: project.workingFolder,
    sshConnectionId: project.sshConnectionId
  }
}

function sanitizeProjectName(rawName: string, fallbackName: string): string {
  const cleaned = rawName
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || fallbackName
}

function deriveProjectNameFromFolder(folderPath: string, fallbackName: string): string {
  const normalized = folderPath.trim().replace(/[\\/]+$/, '')
  const parts = normalized.split(/[\\/]/).filter(Boolean)
  const name = parts[parts.length - 1]
  return name ? sanitizeProjectName(name, fallbackName) : fallbackName
}

function applySuggestedPrompt(prompt: string): void {
  const textarea = document.querySelector('textarea')
  if (textarea instanceof window.HTMLTextAreaElement) {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set
    nativeInputValueSetter?.call(textarea, prompt)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.focus()
    return
  }

  const editor = document.querySelector('[role="textbox"][contenteditable="true"]')
  if (editor instanceof HTMLDivElement) {
    editor.replaceChildren(document.createTextNode(prompt))
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    editor.focus()
  }
}

export function ChatHomePage(): React.JSX.Element {
  const { t } = useTranslation('chat')
  const mode = useUIStore((s) => s.mode)
  const {
    activeProjectId,
    projects,
    activeProjectHomeId,
    activeProjectName,
    workingFolder,
    sshConnectionId
  } = useChatStore(
    useShallow((s) => {
      const project = s.activeProjectId
        ? (s.projects.find((item) => item.id === s.activeProjectId) ?? null)
        : null
      return {
        activeProjectId: s.activeProjectId,
        projects: s.projects,
        activeProjectHomeId: project?.id ?? null,
        activeProjectName: project?.name ?? null,
        workingFolder: project?.workingFolder,
        sshConnectionId: project?.sshConnectionId ?? null
      }
    })
  )
  const selectableProjects = React.useMemo(
    () =>
      projects
        .filter((project) => !project.pluginId)
        .map((project) => toHomeProjectSnapshot(project)),
    [projects]
  )
  const activeProject = React.useMemo<HomeProjectSnapshot | null>(
    () =>
      activeProjectHomeId
        ? {
            id: activeProjectHomeId,
            name: activeProjectName ?? '',
            workingFolder,
            sshConnectionId: sshConnectionId ?? undefined
          }
        : null,
    [activeProjectHomeId, activeProjectName, sshConnectionId, workingFolder]
  )
  const defaultSelectedProjectId =
    activeProjectId && selectableProjects.some((project) => project.id === activeProjectId)
      ? activeProjectId
      : null
  const [selectedProjectId, setSelectedProjectId] = React.useState<string | null>(null)
  const selectedProject =
    selectableProjects.find((project) => project.id === selectedProjectId) ?? null
  const homeProject = selectedProject ?? activeProject
  const homeWorkingFolder =
    selectedProject?.workingFolder ?? (mode === 'chat' ? undefined : workingFolder)
  const homeSshConnectionId =
    selectedProject?.sshConnectionId ?? (mode === 'chat' ? null : sshConnectionId)
  const terminalProjectId = homeProject?.id ?? null
  const terminalDockOpen = useUIStore((s) =>
    terminalProjectId ? Boolean(s.bottomTerminalDockOpenByProjectId[terminalProjectId]) : false
  )
  const { sendMessage } = useChatActions()
  const [folderDialogOpen, setFolderDialogOpen] = React.useState(false)
  const [createProjectDialogOpen, setCreateProjectDialogOpen] = React.useState(false)

  React.useEffect(() => {
    setSelectedProjectId(defaultSelectedProjectId)
  }, [defaultSelectedProjectId])

  React.useEffect(() => {
    if (!selectedProjectId) return
    if (selectableProjects.some((project) => project.id === selectedProjectId)) return
    setSelectedProjectId(null)
  }, [selectableProjects, selectedProjectId])

  React.useEffect(() => {
    if (mode === 'chat' || selectedProjectId || selectableProjects.length === 0) return
    const nextProjectId = activeProjectId ?? selectableProjects[0].id
    setSelectedProjectId(nextProjectId)
    useChatStore.getState().setActiveProjectHome(nextProjectId)
  }, [activeProjectId, mode, selectableProjects, selectedProjectId])

  const handleSelectHomeProject = React.useCallback((projectId: string | null): void => {
    setSelectedProjectId(projectId)
    useChatStore.getState().setActiveProjectHome(projectId)
  }, [])

  const handleCreateProjectWithDirectory = React.useCallback(
    async (folderPath: string, connectionId: string | null): Promise<void> => {
      const chatStore = useChatStore.getState()
      const projectId = await chatStore.createProject({
        name: deriveProjectNameFromFolder(
          folderPath,
          t('input.newProject', { defaultValue: 'New project' })
        ),
        workingFolder: folderPath,
        sshConnectionId: connectionId ?? undefined
      })
      setSelectedProjectId(projectId)
      chatStore.setActiveProjectHome(projectId)
      setCreateProjectDialogOpen(false)
    },
    [t]
  )

  const handleSend = React.useCallback(
    (text: string, images?: ImageAttachment[], options?: SendMessageOptions): void => {
      void (async () => {
        const chatStore = useChatStore.getState()
        const chatWorkingFolder =
          mode === 'chat' ? await ensureDefaultChatWorkingFolder() : undefined
        const projectIdForSession =
          selectedProjectId &&
          chatStore.projects.some((project) => project.id === selectedProjectId)
            ? selectedProjectId
            : null
        const sessionId =
          mode === 'chat' && !projectIdForSession
            ? chatStore.createSession(mode, null, {
                preserveProjectless: true,
                workingFolder: chatWorkingFolder
              })
            : chatStore.createSession(mode, projectIdForSession ?? activeProject?.id ?? undefined)
        useUIStore.getState().navigateToSession(sessionId)
        void sendMessage(text, images, undefined, sessionId, undefined, undefined, {
          ...options,
          clearCompletedTasksOnTurnStart: true
        })
      })()
    },
    [activeProject?.id, mode, selectedProjectId, sendMessage]
  )

  const updateHomeProjectDirectory = React.useCallback(
    async (patch: { workingFolder: string; sshConnectionId: string | null }): Promise<void> => {
      const chatStore = useChatStore.getState()
      let projectId: string | null =
        selectedProject?.id ?? activeProject?.id ?? activeProjectId ?? null
      if (!projectId) {
        const ensured = await chatStore.ensureDefaultProject()
        projectId = ensured?.id ?? null
      }
      if (!projectId) return
      chatStore.setActiveProjectHome(projectId)
      setSelectedProjectId(projectId)
      chatStore.updateProjectDirectory(projectId, patch)
    },
    [activeProject?.id, activeProjectId, selectedProject?.id]
  )

  const quickPrompts =
    mode === 'chat'
      ? [
          {
            prompt: t('messageList.explainAsync'),
            icon: Telescope,
            toneClassName: 'text-[var(--chart-1)]'
          },
          {
            prompt: t('messageList.compareRest'),
            icon: Hammer,
            toneClassName: 'text-[var(--chart-4)]'
          },
          {
            prompt: t('messageList.writeRegex'),
            icon: ScanSearch,
            toneClassName: 'text-[var(--chart-2)]'
          },
          {
            prompt: t('messageList.clarifyIdea'),
            icon: Bug,
            toneClassName: 'text-[var(--chart-3)]'
          }
        ]
      : homeWorkingFolder
        ? [
            {
              prompt: t('messageList.summarizeProject'),
              icon: Telescope,
              toneClassName: 'text-[var(--chart-1)]'
            },
            {
              prompt: t('messageList.addFeature'),
              icon: Hammer,
              toneClassName: 'text-[var(--chart-4)]'
            },
            {
              prompt: t('messageList.addErrorHandling'),
              icon: ScanSearch,
              toneClassName: 'text-[var(--chart-2)]'
            },
            {
              prompt: t('messageList.findBugs'),
              icon: Bug,
              toneClassName: 'text-[var(--chart-3)]'
            }
          ]
        : [
            {
              prompt: t('messageList.reviewCodebase'),
              icon: Telescope,
              toneClassName: 'text-[var(--chart-1)]'
            },
            {
              prompt: t('messageList.addFeature'),
              icon: Hammer,
              toneClassName: 'text-[var(--chart-4)]'
            },
            {
              prompt: t('messageList.addTests'),
              icon: ScanSearch,
              toneClassName: 'text-[var(--chart-2)]'
            },
            {
              prompt: t('messageList.refactorError'),
              icon: Bug,
              toneClassName: 'text-[var(--chart-3)]'
            }
          ]

  const title =
    mode === 'chat'
      ? t('messageList.homeTitleChatQuestion')
      : homeProject
        ? t('messageList.homeTitleBuildQuestion', { name: homeProject.name })
        : t('messageList.startCoding')

  const description =
    mode === 'chat'
      ? t('messageList.startConversationDesc')
      : homeWorkingFolder
        ? t('messageList.startCodingDesc')
        : t('input.noWorkingFolder', { mode })

  return (
    <div className="workspace-chat-home flex min-h-0 flex-1 flex-col overflow-hidden">
      <main className="workspace-chat-home__scroller">
        <div className="workspace-chat-home__layout">
          <section className="workspace-chat-home__hero">
            <div className="workspace-chat-home__hero-content">
              <img
                className="workspace-chat-home__logo"
                src={STARTUP_LOGO_URL}
                alt=""
                aria-hidden="true"
                draggable={false}
              />

              <h1 className="workspace-chat-home__title">{title}</h1>
              <p className="sr-only">{description}</p>
            </div>
          </section>

          <section className="workspace-chat-home__interaction">
            <div className="workspace-chat-home__actions">
              {quickPrompts.map(({ prompt, icon: PromptIcon, toneClassName }) => (
                <button
                  key={prompt}
                  type="button"
                  className="workspace-chat-home__action"
                  onClick={() => applySuggestedPrompt(prompt)}
                >
                  <span className={`workspace-chat-home__action-icon ${toneClassName}`}>
                    <PromptIcon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="workspace-chat-home__action-label">{prompt}</span>
                </button>
              ))}
            </div>

            <div className="workspace-chat-home__composer">
              <InputArea
                sessionId={null}
                onSend={handleSend}
                onSelectFolder={mode !== 'chat' ? () => setFolderDialogOpen(true) : undefined}
                workingFolder={homeWorkingFolder}
                hideWorkingFolderIndicator
                hideWorkingFolderPicker
                isStreaming={false}
                fullWidth
                contextSlot={
                  <NewSessionProjectSelector
                    projects={selectableProjects}
                    selectedProjectId={selectedProjectId ?? defaultSelectedProjectId}
                    allowNoProject={mode === 'chat'}
                    onSelectProject={handleSelectHomeProject}
                    onCreateProject={() => setCreateProjectDialogOpen(true)}
                  />
                }
              />
            </div>
          </section>
        </div>
      </main>

      {homeProject?.id && terminalDockOpen && (homeWorkingFolder || homeSshConnectionId) && (
        <ProjectTerminalDock
          projectId={homeProject.id}
          projectName={homeProject.name}
          workingFolder={homeWorkingFolder ?? null}
          sshConnectionId={homeSshConnectionId}
        />
      )}

      {mode !== 'chat' && (
        <WorkingFolderSelectorDialog
          open={folderDialogOpen}
          onOpenChange={setFolderDialogOpen}
          workingFolder={homeWorkingFolder}
          sshConnectionId={homeSshConnectionId}
          onSelectLocalFolder={(folderPath) =>
            updateHomeProjectDirectory({
              workingFolder: folderPath,
              sshConnectionId: null
            })
          }
          onSelectSshFolder={(folderPath, connectionId) =>
            updateHomeProjectDirectory({
              workingFolder: folderPath,
              sshConnectionId: connectionId
            })
          }
        />
      )}

      <WorkingFolderSelectorDialog
        open={createProjectDialogOpen}
        onOpenChange={setCreateProjectDialogOpen}
        createMode
        projectName={t('input.newProject', { defaultValue: 'New project' })}
        onSelectLocalFolder={(folderPath) => handleCreateProjectWithDirectory(folderPath, null)}
        onSelectSshFolder={(folderPath, connectionId) =>
          handleCreateProjectWithDirectory(folderPath, connectionId)
        }
      />
    </div>
  )
}
