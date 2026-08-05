import * as React from 'react'
import { IPC } from '@renderer/lib/ipc/channels'
import { invokeMessagePackBinary } from '@renderer/lib/ipc/messagepack-ipc-client'
import { toMessagePackChannel } from '../../../shared/messagepack/binary-ipc'

interface GitRepoSummaryResult {
  success?: boolean
  branch?: unknown
}

interface ProjectGitBranchState {
  targetKey: string | null
  branch: string | null
}

function readBranch(result: GitRepoSummaryResult): string | null {
  if (!result.success || typeof result.branch !== 'string') return null
  return result.branch.trim() || null
}

export function useProjectGitBranch(
  workingFolder?: string,
  sshConnectionId?: string | null
): string | null {
  const targetKey = workingFolder
    ? `${sshConnectionId?.trim() || 'local'}\u0000${workingFolder}`
    : null
  const [state, setState] = React.useState<ProjectGitBranchState>({
    targetKey: null,
    branch: null
  })

  React.useEffect(() => {
    let active = true

    if (!workingFolder || !targetKey) return () => undefined

    void invokeMessagePackBinary<GitRepoSummaryResult>(
      toMessagePackChannel(IPC.GIT_GET_REPO_SUMMARY),
      {
        cwd: workingFolder,
        sshConnectionId: sshConnectionId ?? null
      }
    )
      .then((result) => {
        // 项目快速切换时旧请求可能后返回；只允许当前项目的结果更新上下文栏。
        if (active) setState({ targetKey, branch: readBranch(result) })
      })
      .catch(() => {
        // 非 Git 目录属于正常边界，上下文栏直接隐藏分支，不能用错误提示打断新建对话。
        if (active) setState({ targetKey, branch: null })
      })

    return () => {
      active = false
    }
  }, [sshConnectionId, targetKey, workingFolder])

  // Effect 执行前就先按请求键过滤，避免切换项目的首帧闪现上一个项目的分支。
  return state.targetKey === targetKey ? state.branch : null
}
