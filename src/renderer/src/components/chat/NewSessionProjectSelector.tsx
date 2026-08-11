import * as React from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GitBranch,
  Laptop,
  Loader2,
  Plus,
  Search,
  Server,
  X
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { CodexFolderClosedIcon } from '@renderer/components/layout/CodexSidebarIcons'
import { useProjectGitBranch } from '@renderer/hooks/use-project-git-branch'
import { cn } from '@renderer/lib/utils'
import type { Project } from '@renderer/stores/chat-store'

export type NewSessionProjectOption = Pick<
  Project,
  'id' | 'name' | 'pluginId' | 'workingFolder' | 'sshConnectionId'
>

interface NewSessionProjectSelectorProps {
  projects: NewSessionProjectOption[]
  selectedProjectId: string | null
  allowNoProject?: boolean
  onSelectProject: (projectId: string | null) => void
  onCreateProject: () => void
  className?: string
}

export function NewSessionProjectSelector({
  projects,
  selectedProjectId,
  allowNoProject = true,
  onSelectProject,
  onCreateProject,
  className
}: NewSessionProjectSelectorProps): React.JSX.Element {
  const { t } = useTranslation('chat')
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [branchOpen, setBranchOpen] = React.useState(false)
  const [branchQuery, setBranchQuery] = React.useState('')
  const [createBranchOpen, setCreateBranchOpen] = React.useState(false)
  const [newBranchName, setNewBranchName] = React.useState('')
  const [branchActionBusy, setBranchActionBusy] = React.useState(false)
  const visibleProjects = React.useMemo(
    () => projects.filter((project) => !project.pluginId),
    [projects]
  )
  const selectedProject =
    visibleProjects.find((project) => project.id === selectedProjectId) ?? null
  const normalizedQuery = query.trim().toLowerCase()
  const filteredProjects = normalizedQuery
    ? visibleProjects.filter((project) => project.name.toLowerCase().includes(normalizedQuery))
    : visibleProjects
  const projectLabel = selectedProject?.name ?? t('input.noProject', { defaultValue: 'No project' })
  const transportLabel = selectedProject
    ? selectedProject.sshConnectionId
      ? t('fileChange.transport.ssh', { defaultValue: 'SSH' })
      : t('fileChange.transport.local', { defaultValue: 'Local' })
    : t('input.globalSession', { defaultValue: 'Global session' })
  const {
    branch,
    branches,
    loading: branchLoading,
    error: branchError,
    checkoutBranch: checkoutProjectBranch,
    createAndCheckoutBranch
  } = useProjectGitBranch(selectedProject?.workingFolder, selectedProject?.sshConnectionId)
  const normalizedBranchQuery = branchQuery.trim().toLowerCase()
  const localBranches = React.useMemo(
    () => branches.filter((item) => item.type === 'local' && !item.fullName.endsWith('/HEAD')),
    [branches]
  )
  const filteredBranches = normalizedBranchQuery
    ? localBranches.filter((item) => item.name.toLowerCase().includes(normalizedBranchQuery))
    : localBranches

  const selectProject = React.useCallback(
    (projectId: string | null): void => {
      onSelectProject(projectId)
      setOpen(false)
      setQuery('')
    },
    [onSelectProject]
  )

  const handleCreateProject = React.useCallback((): void => {
    setOpen(false)
    setQuery('')
    onCreateProject()
  }, [onCreateProject])

  const handleCheckoutBranch = React.useCallback(
    async (name: string): Promise<void> => {
      if (branchActionBusy || !name || name === branch) return

      setBranchActionBusy(true)
      const result = await checkoutProjectBranch(name)
      setBranchActionBusy(false)
      if (!result.success) {
        toast.error(
          result.error ??
            t('input.branchCheckoutFailed', { defaultValue: 'Failed to switch branch' })
        )
        return
      }

      setBranchOpen(false)
      setBranchQuery('')
    },
    [branch, branchActionBusy, checkoutProjectBranch, t]
  )

  const openCreateBranchDialog = React.useCallback((): void => {
    setBranchOpen(false)
    setBranchQuery('')
    setNewBranchName('')
    setCreateBranchOpen(true)
  }, [])

  const handleCreateBranch = React.useCallback(async (): Promise<void> => {
    const name = newBranchName.trim()
    if (!name || branchActionBusy) return

    setBranchActionBusy(true)
    const result = await createAndCheckoutBranch(name)
    setBranchActionBusy(false)
    if (!result.success) {
      toast.error(
        result.error ?? t('input.branchCreateFailed', { defaultValue: 'Failed to create branch' })
      )
      return
    }

    setCreateBranchOpen(false)
    setNewBranchName('')
    toast.success(t('git.branchCreated', { defaultValue: 'Branch created' }))
  }, [branchActionBusy, createAndCheckoutBranch, newBranchName, t])

  return (
    <span
      className={cn(
        'composer-home-context type-control flex min-h-10 w-full min-w-0 items-center gap-3 px-4',
        className
      )}
    >
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (nextOpen) {
            setBranchOpen(false)
            setBranchQuery('')
          }
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={branchActionBusy}
            className="composer-home-context__project inline-flex h-7 max-w-[min(22rem,55%)] min-w-0 items-center gap-1.5 rounded-[4px] px-1 transition-colors disabled:cursor-default disabled:opacity-60"
            aria-label={t('input.selectProject', { defaultValue: 'Select project' })}
            title={selectedProject?.workingFolder ?? projectLabel}
          >
            <CodexFolderClosedIcon className="size-4 shrink-0" />
            <span className="min-w-0 truncate">{projectLabel}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          sideOffset={4}
          className="composer-codex-menu composer-codex-menu--project"
        >
          <div className="composer-codex-menu__search">
            <Search className="size-3.5 shrink-0" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('input.searchProjects', { defaultValue: 'Search projects' })}
              className="composer-codex-menu__search-input"
              autoFocus
            />
          </div>

          <div className="composer-codex-menu__list">
            {filteredProjects.length > 0 ? (
              filteredProjects.map((project) => {
                const selected = project.id === selectedProjectId
                return (
                  <button
                    key={project.id}
                    type="button"
                    className="composer-codex-menu__item"
                    data-selected={selected ? 'true' : undefined}
                    onClick={() => selectProject(project.id)}
                    title={project.workingFolder ?? project.name}
                  >
                    {project.sshConnectionId ? (
                      <Server className="composer-codex-menu__item-icon" />
                    ) : (
                      <CodexFolderClosedIcon className="composer-codex-menu__item-icon" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{project.name}</span>
                    {selected ? <Check className="composer-codex-menu__item-check" /> : null}
                  </button>
                )
              })
            ) : (
              <div className="composer-codex-menu__message">
                {t('input.noMatchingProjects', { defaultValue: 'No matching projects' })}
              </div>
            )}
          </div>

          <div className="composer-codex-menu__footer">
            <div className="composer-codex-menu__separator" aria-hidden="true" />
            <button
              type="button"
              className="composer-codex-menu__item"
              onClick={handleCreateProject}
            >
              <FolderPlus className="composer-codex-menu__item-icon" />
              <span className="min-w-0 flex-1 truncate">
                {t('input.addProject', { defaultValue: 'Add project' })}
              </span>
              <ChevronRight className="composer-codex-menu__item-icon" />
            </button>
            {allowNoProject ? (
              <button
                type="button"
                className="composer-codex-menu__item"
                data-selected={!selectedProjectId ? 'true' : undefined}
                onClick={() => selectProject(null)}
              >
                <X className="composer-codex-menu__item-icon" />
                <span className="min-w-0 flex-1 truncate">
                  {t('input.noProject', { defaultValue: 'No project' })}
                </span>
                {!selectedProjectId ? <Check className="composer-codex-menu__item-check" /> : null}
              </button>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>

      <span className="composer-home-context__status inline-flex h-7 min-w-0 items-center gap-1.5">
        {selectedProject?.sshConnectionId ? (
          <Server className="size-4 shrink-0" />
        ) : (
          <Laptop className="size-4 shrink-0" />
        )}
        <span className="truncate">{transportLabel}</span>
      </span>

      {branch ? (
        <Popover
          open={branchOpen}
          onOpenChange={(nextOpen) => {
            setBranchOpen(nextOpen)
            if (nextOpen) setOpen(false)
            if (!nextOpen) setBranchQuery('')
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={branchLoading || branchActionBusy}
              className={cn(
                'composer-home-context__branch composer-codex-trigger inline-flex items-center transition-colors',
                (branchLoading || branchActionBusy) && 'opacity-70'
              )}
              aria-label={t('input.selectBranch', { defaultValue: 'Select branch' })}
              aria-busy={branchLoading || branchActionBusy}
              title={branch}
            >
              <GitBranch className="size-4 shrink-0" />
              <span className="min-w-0 truncate">{branch}</span>
              <ChevronDown className="size-4 shrink-0 opacity-55" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            side="top"
            sideOffset={4}
            className="composer-codex-menu composer-codex-menu--branch"
          >
            <div className="composer-codex-menu__search">
              <Search className="size-3.5 shrink-0" />
              <Input
                value={branchQuery}
                onChange={(event) => setBranchQuery(event.target.value)}
                placeholder={t('input.searchBranches', { defaultValue: 'Search branches' })}
                className="composer-codex-menu__search-input"
                autoFocus
              />
            </div>

            <div className="composer-codex-menu__list">
              <div className="composer-codex-menu__section-label">
                {t('input.branches', { defaultValue: 'Branches' })}
              </div>
              {branchLoading && localBranches.length === 0 ? (
                <div className="composer-codex-menu__message flex items-center gap-2">
                  <Loader2 className="size-3.5 animate-spin" />
                  {t('input.loadingBranches', { defaultValue: 'Loading branches...' })}
                </div>
              ) : filteredBranches.length > 0 ? (
                filteredBranches.map((item) => {
                  const isCurrent = item.isCurrent || item.name === branch
                  return (
                    <button
                      key={item.fullName}
                      type="button"
                      disabled={branchActionBusy}
                      className="composer-codex-menu__item"
                      data-selected={isCurrent ? 'true' : undefined}
                      onClick={() => void handleCheckoutBranch(item.name)}
                      title={item.name}
                    >
                      <GitBranch className="composer-codex-menu__item-icon" />
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                      {isCurrent ? <Check className="composer-codex-menu__item-check" /> : null}
                    </button>
                  )
                })
              ) : (
                <div className="composer-codex-menu__message">
                  {branchError
                    ? t('input.branchesUnavailable', { defaultValue: 'Branches unavailable' })
                    : t('input.noMatchingBranches', { defaultValue: 'No matching branches' })}
                </div>
              )}
            </div>

            <div className="composer-codex-menu__footer">
              <div className="composer-codex-menu__separator" aria-hidden="true" />
              <button
                type="button"
                disabled={branchActionBusy}
                className="composer-codex-menu__item"
                onClick={openCreateBranchDialog}
              >
                <Plus className="composer-codex-menu__item-icon" />
                <span className="min-w-0 flex-1 truncate">
                  {t('input.createAndCheckoutBranch', {
                    defaultValue: 'Create and checkout new branch...'
                  })}
                </span>
              </button>
            </div>
          </PopoverContent>
        </Popover>
      ) : null}

      <Dialog
        open={createBranchOpen}
        onOpenChange={(nextOpen) => {
          if (!branchActionBusy) setCreateBranchOpen(nextOpen)
        }}
      >
        <DialogContent className="gap-3 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              {t('input.createBranchTitle', { defaultValue: 'Create and checkout branch' })}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t('input.createBranchDescription', {
                defaultValue: 'Enter a name for the new local branch.'
              })}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={newBranchName}
            onChange={(event) => setNewBranchName(event.target.value)}
            placeholder={t('git.newBranchPlaceholder', { defaultValue: 'New branch name' })}
            className="h-9 text-sm"
            autoFocus
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void handleCreateBranch()
              }
            }}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={branchActionBusy}
              onClick={() => setCreateBranchOpen(false)}
            >
              {t('git.branchDialogCancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!newBranchName.trim() || branchActionBusy}
              onClick={() => void handleCreateBranch()}
            >
              {branchActionBusy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t('input.createAndCheckout', { defaultValue: 'Create and checkout' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </span>
  )
}
