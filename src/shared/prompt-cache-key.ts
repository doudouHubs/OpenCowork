export interface PromptCacheKeyScope {
  providerId?: string | null
  model?: string | null
  projectId?: string | null
  workingFolder?: string | null
  sshConnectionId?: string | null
  target?: string | null
}

export function normalizePromptCacheScopePart(value?: string | null): string {
  return (value ?? '').trim().replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase()
}

export function hasPromptCacheScopeIdentity(scope: PromptCacheKeyScope): boolean {
  return Boolean(
    normalizePromptCacheScopePart(scope.providerId) ||
    normalizePromptCacheScopePart(scope.model) ||
    normalizePromptCacheScopePart(scope.projectId) ||
    normalizePromptCacheScopePart(scope.workingFolder) ||
    normalizePromptCacheScopePart(scope.sshConnectionId)
  )
}

export function buildPromptCacheScopeIdentity(scope: PromptCacheKeyScope): string {
  // target 只区分本地与 SSH；具体目录和连接 ID 单独保留，避免同一目录的两种执行通道串缓存。
  const target =
    normalizePromptCacheScopePart(scope.target) || (scope.sshConnectionId ? 'ssh' : 'local')
  return [
    `provider=${normalizePromptCacheScopePart(scope.providerId)}`,
    `model=${normalizePromptCacheScopePart(scope.model)}`,
    `target=${target}`,
    `project=${normalizePromptCacheScopePart(scope.projectId)}`,
    `folder=${normalizePromptCacheScopePart(scope.workingFolder)}`,
    `ssh=${normalizePromptCacheScopePart(scope.sshConnectionId)}`
  ].join('\n')
}

export function formatPromptCacheKey(installHash: string, workspaceHash?: string): string {
  return workspaceHash ? `ocw-ws-${installHash}-${workspaceHash}` : `ocw-global-${installHash}`
}
