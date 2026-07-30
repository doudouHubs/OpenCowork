import { CircleHelp, FilePlus2, Keyboard, PanelLeft, PanelRight, Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { useUIStore } from '@renderer/stores/ui-store'
import { WindowControls } from './WindowControls'

interface WorkspaceWindowChromeProps {
  onCreateChat: () => void
}

export function WorkspaceWindowChrome({
  onCreateChat
}: WorkspaceWindowChromeProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const isMac = /Mac/.test(navigator.userAgent)
  const toggleLeftSidebar = useUIStore((state) => state.toggleLeftSidebar)
  const toggleRightPanel = useUIStore((state) => state.toggleRightPanel)
  const openSettingsPage = useUIStore((state) => state.openSettingsPage)
  const setConversationGuideOpen = useUIStore((state) => state.setConversationGuideOpen)
  const setShortcutsOpen = useUIStore((state) => state.setShortcutsOpen)

  return (
    <header
      className={`workspace-window-chrome titlebar-drag relative flex h-9 shrink-0 items-center ${
        isMac ? 'pl-[104px]' : ''
      }`}
    >
      {/* 顶栏只暴露已有工作区操作，避免出现看似应用菜单却没有执行结果的空入口。 */}
      <div
        className={`workspace-window-chrome-content flex h-full min-w-0 flex-1 items-center ${
          isMac ? '' : 'pr-[132px]'
        }`}
      >
        <span className="workspace-window-brand shrink-0">OpenCowork</span>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="workspace-window-menu-trigger titlebar-no-drag h-7 gap-1 px-2"
            >
              {t('appMenu.file')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <DropdownMenuItem onSelect={onCreateChat}>
              <FilePlus2 className="size-4" />
              {t('appMenu.newChat')}
              <DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => openSettingsPage('general')}>
              <Settings2 className="size-4" />
              {t('appMenu.settings')}
              <DropdownMenuShortcut>Ctrl+,</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="workspace-window-menu-trigger titlebar-no-drag h-7 gap-1 px-2"
            >
              {t('appMenu.view')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem onSelect={toggleLeftSidebar}>
              <PanelLeft className="size-4" />
              {t('appMenu.toggleSidebar')}
              <DropdownMenuShortcut>Ctrl+B</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleRightPanel}>
              <PanelRight className="size-4" />
              {t('appMenu.toggleInspector')}
              <DropdownMenuShortcut>Ctrl+Shift+B</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="workspace-window-menu-trigger titlebar-no-drag h-7 gap-1 px-2"
            >
              {t('appMenu.help')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <DropdownMenuItem onSelect={() => setConversationGuideOpen(true)}>
              <CircleHelp className="size-4" />
              {t('appMenu.guide')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
              <Keyboard className="size-4" />
              {t('appMenu.shortcuts')}
              <DropdownMenuShortcut>Ctrl+/</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* macOS 的交通灯由系统叠加在此区域，Windows 则使用现有 IPC 窗口控制。 */}
      {!isMac ? (
        <div className="absolute right-0 top-0 z-10">
          <WindowControls compact />
        </div>
      ) : null}
    </header>
  )
}
