import {
  Briefcase,
  Check,
  ChevronDown,
  CircleHelp,
  Code2,
  Send,
  ShieldCheck
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { cn } from '@renderer/lib/utils'
import { useChatStore } from '@renderer/stores/chat-store'
import { useUIStore, type AppMode } from '@renderer/stores/ui-store'

function getModeOptions(
  tCommon: (key: string) => string,
  options: { includeChat: boolean; includeProjectModes: boolean }
): Array<{
  value: AppMode
  label: string
  description: string
  icon: React.JSX.Element
}> {
  const projectModeOptions: Array<{
    value: AppMode
    label: string
    description: string
    icon: React.JSX.Element
  }> = []

  if (options.includeProjectModes) {
    projectModeOptions.push(
      {
        value: 'clarify',
        label: tCommon('mode.clarify'),
        description: tCommon('mode.descriptions.clarify'),
        icon: <CircleHelp className="size-3.5 text-inherit" />
      },
      {
        value: 'cowork',
        label: tCommon('mode.cowork'),
        description: tCommon('mode.descriptions.cowork'),
        icon: <Briefcase className="size-3.5 text-inherit" />
      },
      {
        value: 'code',
        label: tCommon('mode.code'),
        description: tCommon('mode.descriptions.code'),
        icon: <Code2 className="size-3.5 text-inherit" />
      },
      {
        value: 'acp',
        label: tCommon('mode.acp'),
        description: tCommon('mode.descriptions.acp'),
        icon: <ShieldCheck className="size-3.5 text-inherit" />
      }
    )
  }

  if (!options.includeChat) return projectModeOptions

  return [
    {
      value: 'chat',
      label: tCommon('mode.chat'),
      description: tCommon('mode.descriptions.chat'),
      icon: <Send className="size-3.5 text-inherit" />
    },
    ...projectModeOptions
  ]
}

export function WorkspaceModeSwitcher(): React.JSX.Element {
  const { t: tCommon } = useTranslation('common')
  const chatView = useUIStore((state) => state.chatView)
  const mode = useUIStore((state) => state.mode)
  const setMode = useUIStore((state) => state.setMode)
  const activeSessionId = useChatStore((state) => state.activeSessionId)
  const activeSessionProjectId = useChatStore((state) => {
    if (!state.activeSessionId) return null
    return state.sessions.find((session) => session.id === state.activeSessionId)?.projectId ?? null
  })
  const activeSessionIsStreaming = useChatStore((state) =>
    state.activeSessionId ? Boolean(state.streamingMessages[state.activeSessionId]) : false
  )
  const updateSessionMode = useChatStore((state) => state.updateSessionMode)

  const hasActiveSession = chatView === 'session' && Boolean(activeSessionId)
  const isProjectSession = hasActiveSession && Boolean(activeSessionProjectId)
  const allModeOptions = getModeOptions(tCommon, {
    includeChat: hasActiveSession || chatView === 'home',
    includeProjectModes: isProjectSession || (chatView !== 'home' && chatView !== 'session')
  })
  const activeMode =
    allModeOptions.find((option) => option.value === mode) ??
    allModeOptions.find((option) => option.value === 'cowork') ??
    allModeOptions[0]!

  const handleModeSwitch = (nextMode: AppMode): void => {
    setMode(nextMode)
    if (chatView === 'session' && activeSessionId) {
      updateSessionMode(activeSessionId, nextMode)
    }
  }

  const sidebarTrigger = (
    <Button
      variant="ghost"
      size="sm"
      data-tour="mode-switch"
      // 直接子级的下拉箭头会命中通用 Button 的 has-[>svg] 内边距；这里归零并取消焦点环，
      // 让模式入口与 Codex 一样保持无边框，图标和下方导航共用 16px 前导槽位。
      className="workspace-sidebar-mode-switcher titlebar-no-drag group h-7 gap-1 rounded-md px-0 has-[>svg]:px-0 hover:bg-transparent focus-visible:border-transparent focus-visible:ring-0 data-[state=open]:bg-transparent"
      disabled={activeSessionIsStreaming}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="workspace-sidebar-mode-icon flex size-4 shrink-0 items-center justify-center"
        >
          {activeMode.icon}
        </span>
        <span className="font-semibold">{activeMode.label}</span>
      </span>
      <ChevronDown className="workspace-sidebar-mode-chevron size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180" />
    </Button>
  )

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{sidebarTrigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 p-1.5">
        {allModeOptions.map((option) => {
          const active = mode === option.value
          return (
            <DropdownMenuItem
              key={option.value}
              className={cn(
                'group items-start gap-2.5 rounded-lg px-2 py-2',
                active && 'bg-accent/50 focus:bg-accent'
              )}
              onSelect={() => handleModeSwitch(option.value)}
            >
              <span
                className={cn(
                  'mt-px flex size-7 shrink-0 items-center justify-center rounded-md border transition-colors',
                  active
                    ? 'border-primary/30 bg-primary/10 text-primary'
                    : 'border-border/60 bg-muted/40 text-muted-foreground group-focus:text-foreground'
                )}
              >
                {option.icon}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="type-control flex items-center gap-1.5 leading-none text-foreground">
                  {option.label}
                  {active ? <Check className="size-3.5 text-primary" strokeWidth={2.5} /> : null}
                </span>
                <span className="type-meta leading-snug text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
