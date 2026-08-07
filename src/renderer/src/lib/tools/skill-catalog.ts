import type {
  SkillCatalogDiagnostic,
  SkillCatalogEntry,
  SkillCatalogSnapshot
} from '../../../../shared/skill-catalog-types'
import { IPC } from '../ipc/channels'
import { ipcClient } from '../ipc/ipc-client'

const SKILL_CATALOG_VERSION = 1

export type RequestSkillCatalogOptions = {
  workingFolder?: string
  sshConnectionId?: string
  availableTools?: string[]
  mcpServers?: string[]
}

/**
 * 每次运行都重新取得目录快照。项目根和 SSH 连接是请求上下文，放入全局缓存会让
 * 两个并发会话读到彼此的项目技能，因此这里只返回不可变值，不维护共享当前目录。
 */
export async function loadRequestSkillCatalog(
  options: RequestSkillCatalogOptions
): Promise<SkillCatalogSnapshot> {
  const localCatalog = await loadLocalCatalog(options)
  if (!options.sshConnectionId || !options.workingFolder?.trim()) return localCatalog

  const remoteCatalog = await loadSshProjectCatalog(options)
  return mergeSkillCatalogs([localCatalog, remoteCatalog])
}

export function getPromptVisibleSkills(catalog: SkillCatalogSnapshot | undefined): SkillCatalogEntry[] {
  if (!catalog) return []
  return catalog.entries
    .filter((entry) => entry.enabled && entry.promptVisible)
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id))
}

/** `allow_implicit_invocation: false` skills stay callable for an explicit user request. */
export function getCallableSkills(catalog: SkillCatalogSnapshot | undefined): SkillCatalogEntry[] {
  if (!catalog) return []
  return catalog.entries
    .filter((entry) => entry.enabled && entry.callable)
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id))
}

export function mergeSkillCatalogs(catalogs: SkillCatalogSnapshot[]): SkillCatalogSnapshot {
  const entries: SkillCatalogEntry[] = []
  const diagnostics: SkillCatalogDiagnostic[] = []
  const seenIds = new Set<string>()
  let generatedAt = 0

  for (const catalog of catalogs) {
    generatedAt = Math.max(generatedAt, catalog.generatedAt)
    diagnostics.push(...catalog.diagnostics)
    for (const entry of catalog.entries) {
      if (seenIds.has(entry.id)) {
        diagnostics.push({
          code: 'duplicate-skill-entry-id',
          severity: 'error',
          message: `Duplicate skill entry id was ignored: ${entry.id}`,
          entryId: entry.id,
          sourceId: entry.source.id,
          path: entry.manifestPath
        })
        continue
      }
      seenIds.add(entry.id)
      entries.push(entry)
    }
  }

  entries.sort((left, right) => left.id.localeCompare(right.id))
  applyQualifiedDisplayNames(entries)
  return {
    version: SKILL_CATALOG_VERSION,
    revision: catalogs.map((catalog) => catalog.revision).join('|') || 'empty',
    generatedAt: generatedAt || Date.now(),
    entries,
    diagnostics
  }
}

async function loadLocalCatalog(
  options: RequestSkillCatalogOptions
): Promise<SkillCatalogSnapshot> {
  try {
    // SSH workingFolder 是远端路径，不能传给本机 Worker 当成本地项目根扫描。
    const result = (await ipcClient.invoke(IPC.SKILLS_CATALOG, {
      ...(options.sshConnectionId ? {} : { workingFolder: options.workingFolder }),
      availableTools: options.availableTools ?? [],
      mcpServers: options.mcpServers ?? []
    })) as SkillCatalogSnapshot
    return normalizeCatalog(result, 'local-skill-catalog-invalid')
  } catch (error) {
    return createFailureCatalog('local-skill-catalog-failed', error)
  }
}

async function loadSshProjectCatalog(
  options: RequestSkillCatalogOptions
): Promise<SkillCatalogSnapshot> {
  try {
    const result = (await ipcClient.invoke(IPC.SSH_SKILLS_CATALOG, {
      connectionId: options.sshConnectionId,
      workingFolder: options.workingFolder,
      availableTools: options.availableTools ?? [],
      mcpServers: options.mcpServers ?? []
    })) as SkillCatalogSnapshot
    return normalizeCatalog(result, 'ssh-skill-catalog-invalid')
  } catch (error) {
    return createFailureCatalog('ssh-skill-catalog-failed', error)
  }
}

function normalizeCatalog(
  value: SkillCatalogSnapshot | null | undefined,
  invalidCode: string
): SkillCatalogSnapshot {
  if (
    !value ||
    typeof value !== 'object' ||
    !Array.isArray(value.entries) ||
    !Array.isArray(value.diagnostics) ||
    typeof value.revision !== 'string'
  ) {
    return createFailureCatalog(invalidCode, 'The skill catalog response has an invalid shape.')
  }
  return {
    version: typeof value.version === 'number' ? value.version : SKILL_CATALOG_VERSION,
    revision: value.revision,
    generatedAt: typeof value.generatedAt === 'number' ? value.generatedAt : Date.now(),
    entries: value.entries,
    diagnostics: value.diagnostics
  }
}

function createFailureCatalog(code: string, error: unknown): SkillCatalogSnapshot {
  return {
    version: SKILL_CATALOG_VERSION,
    revision: `${code}:${Date.now()}`,
    generatedAt: Date.now(),
    entries: [],
    diagnostics: [
      {
        code,
        severity: 'warning',
        message: error instanceof Error ? error.message : String(error)
      }
    ]
  }
}

function applyQualifiedDisplayNames(entries: SkillCatalogEntry[]): void {
  const names = new Map<string, number>()
  for (const entry of entries) {
    const key = entry.name.toLocaleLowerCase()
    names.set(key, (names.get(key) ?? 0) + 1)
  }
  for (const entry of entries) {
    if ((names.get(entry.name.toLocaleLowerCase()) ?? 0) > 1) {
      entry.displayName = `${entry.name} (${entry.source.displayName})`
    }
  }
}
