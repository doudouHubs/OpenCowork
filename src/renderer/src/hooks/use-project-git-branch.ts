import * as React from 'react'
import { IPC } from '@renderer/lib/ipc/channels'
import { invokeMessagePackBinary } from '@renderer/lib/ipc/messagepack-ipc-client'
import { toMessagePackChannel } from '../../../shared/messagepack/binary-ipc'

interface GitRepoSummaryResult {
  success?: boolean
  branch?: unknown
}

export interface ProjectGitBranch {
  name: string
  fullName: string
  type: 'local' | 'remote'
  isCurrent: boolean
}

interface GitBranchListResult {
  success?: boolean
  current?: unknown
  branches?: unknown
  error?: unknown
}

interface GitMutationResult {
  success?: boolean
  error?: unknown
}

interface ProjectGitBranchState {
  targetKey: string | null
  branch: string | null
  branches: ProjectGitBranch[]
  loading: boolean
  error: string | null
}

export interface ProjectGitBranchActionResult {
  success: boolean
  error?: string
}

export interface ProjectGitBranchController {
  branch: string | null
  branches: ProjectGitBranch[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  checkoutBranch: (name: string) => Promise<ProjectGitBranchActionResult>
  createAndCheckoutBranch: (name: string) => Promise<ProjectGitBranchActionResult>
}

function readBranch(result: GitRepoSummaryResult): string | null {
  if (!result.success || typeof result.branch !== 'string') return null
  return result.branch.trim() || null
}

function readCurrentBranch(result: GitBranchListResult): string | null {
  if (!result.success || typeof result.current !== 'string') return null
  return result.current.trim() || null
}

function readBranches(result: GitBranchListResult): ProjectGitBranch[] {
  if (!result.success || !Array.isArray(result.branches)) return []

  return result.branches.flatMap((item): ProjectGitBranch[] => {
    if (!item || typeof item !== 'object') return []

    const branch = item as {
      name?: unknown
      fullName?: unknown
      type?: unknown
      isCurrent?: unknown
    }
    if (
      typeof branch.name !== 'string' ||
      typeof branch.fullName !== 'string' ||
      (branch.type !== 'local' && branch.type !== 'remote')
    ) {
      return []
    }

    const name = branch.name.trim()
    const fullName = branch.fullName.trim()
    if (!name || !fullName) return []
    const type = branch.type === 'remote' ? 'remote' : 'local'

    return [
      {
        name,
        fullName,
        type,
        isCurrent: branch.isCurrent === true
      }
    ]
  })
}

function readError(result: { error?: unknown }, fallback: string): string {
  return typeof result.error === 'string' && result.error.trim() ? result.error : fallback
}

function readThrownError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

export function useProjectGitBranch(
  workingFolder?: string,
  sshConnectionId?: string | null
): ProjectGitBranchController {
  const targetKey = workingFolder
    ? `${sshConnectionId?.trim() || 'local'}\u0000${workingFolder}`
    : null
  const [state, setState] = React.useState<ProjectGitBranchState>({
    targetKey: null,
    branch: null,
    branches: [],
    loading: false,
    error: null
  })
  const requestRevisionRef = React.useRef(0)
  const targetKeyRef = React.useRef(targetKey)
  targetKeyRef.current = targetKey

  const refresh = React.useCallback(async (): Promise<void> => {
    const requestKey = targetKey
    const requestRevision = ++requestRevisionRef.current

    if (!workingFolder || !requestKey) {
      setState({ targetKey: requestKey, branch: null, branches: [], loading: false, error: null })
      return
    }

    setState((previous) => ({
      targetKey: requestKey,
      // 同一项目刷新时保留旧值，避免 checkout 成功后的短暂查询窗口让布局跳动。
      branch: previous.targetKey === requestKey ? previous.branch : null,
      branches: previous.targetKey === requestKey ? previous.branches : [],
      loading: true,
      error: null
    }))

    try {
      const [summaryResult, branchesResult] = await Promise.all([
        invokeMessagePackBinary<GitRepoSummaryResult>(
          toMessagePackChannel(IPC.GIT_GET_REPO_SUMMARY),
          {
            cwd: workingFolder,
            sshConnectionId: sshConnectionId ?? null
          }
        ),
        invokeMessagePackBinary<GitBranchListResult>(toMessagePackChannel(IPC.GIT_LIST_BRANCHES), {
          cwd: workingFolder,
          sshConnectionId: sshConnectionId ?? null
        })
      ])

      // 项目快速切换或连续刷新时，旧结果不能覆盖当前项目的 Git 上下文。
      if (requestRevisionRef.current !== requestRevision || targetKeyRef.current !== requestKey)
        return

      const branches = readBranches(branchesResult)
      setState({
        targetKey: requestKey,
        branch: readBranch(summaryResult) ?? readCurrentBranch(branchesResult),
        branches,
        loading: false,
        error: branchesResult.success ? null : readError(branchesResult, 'Failed to load branches')
      })
    } catch (error) {
      if (requestRevisionRef.current !== requestRevision || targetKeyRef.current !== requestKey)
        return

      // 非 Git 目录属于正常边界，上下文栏直接隐藏分支，不打断新建对话。
      setState({
        targetKey: requestKey,
        branch: null,
        branches: [],
        loading: false,
        error: readThrownError(error, 'Failed to load Git branches')
      })
    }
  }, [sshConnectionId, targetKey, workingFolder])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  const checkoutBranch = React.useCallback(
    async (name: string): Promise<ProjectGitBranchActionResult> => {
      if (!workingFolder || !targetKey) {
        return { success: false, error: 'No Git project selected' }
      }

      try {
        const result = await invokeMessagePackBinary<GitMutationResult>(
          toMessagePackChannel(IPC.GIT_CHECKOUT_BRANCH),
          {
            cwd: workingFolder,
            sshConnectionId: sshConnectionId ?? null,
            name
          }
        )
        if (!result.success) {
          return { success: false, error: readError(result, 'Failed to checkout branch') }
        }

        await refresh()
        return { success: true }
      } catch (error) {
        return { success: false, error: readThrownError(error, 'Failed to checkout branch') }
      }
    },
    [refresh, sshConnectionId, targetKey, workingFolder]
  )

  const createAndCheckoutBranch = React.useCallback(
    async (name: string): Promise<ProjectGitBranchActionResult> => {
      if (!workingFolder || !targetKey) {
        return { success: false, error: 'No Git project selected' }
      }

      try {
        const target = {
          cwd: workingFolder,
          sshConnectionId: sshConnectionId ?? null
        }
        const createResult = await invokeMessagePackBinary<GitMutationResult>(
          toMessagePackChannel(IPC.GIT_CREATE_BRANCH),
          { ...target, name }
        )
        if (!createResult.success) {
          return { success: false, error: readError(createResult, 'Failed to create branch') }
        }

        const checkoutResult = await invokeMessagePackBinary<GitMutationResult>(
          toMessagePackChannel(IPC.GIT_CHECKOUT_BRANCH),
          { ...target, name }
        )
        if (!checkoutResult.success) {
          await refresh()
          return {
            success: false,
            error: readError(checkoutResult, 'Failed to checkout branch')
          }
        }

        await refresh()
        return { success: true }
      } catch (error) {
        return { success: false, error: readThrownError(error, 'Failed to create branch') }
      }
    },
    [refresh, sshConnectionId, targetKey, workingFolder]
  )

  const isCurrentTarget = state.targetKey === targetKey
  return {
    branch: isCurrentTarget ? state.branch : null,
    branches: isCurrentTarget ? state.branches : [],
    loading: isCurrentTarget ? state.loading : Boolean(targetKey),
    error: isCurrentTarget ? state.error : null,
    refresh,
    checkoutBranch,
    createAndCheckoutBranch
  }
}
