/**
 * 跨进程技能目录契约。
 *
 * 技能的展示名称不是唯一标识：同名包可以来自不同的 Codex 根、插件或项目。
 * 所有读、执行和管理操作都必须使用稳定的 entry id，避免按名称覆盖导致静默丢包。
 */
export const SKILL_CATALOG_PROTOCOL_VERSION = 1

export type SkillScope = 'user' | 'repo' | 'system' | 'admin'

export type SkillSourceKind =
  | 'opencowork-local'
  | 'codex-user'
  | 'codex-legacy'
  | 'codex-plugin'
  | 'codex-system'
  | 'codex-project'
  | 'codex-ssh-project'

export type SkillDiagnosticSeverity = 'info' | 'warning' | 'error'

export type SkillDependencyKind = 'command' | 'mcp' | 'tool' | 'unknown'

export interface SkillDependency {
  kind: SkillDependencyKind
  value: string
  description?: string
  transport?: string
  command?: string
  url?: string
}

export interface SkillPolicy {
  allowImplicitInvocation?: boolean
  products: string[]
}

/** Codex `agents/openai.yaml` presentation metadata; it is retained without changing behavior. */
export interface SkillInterfaceMetadata {
  displayName?: string
  shortDescription?: string
  iconSmall?: string
  iconLarge?: string
  brandColor?: string
  defaultPrompt?: string
}

export interface SkillDependencyStatus {
  dependency: SkillDependency
  available: boolean
  blocking: boolean
  message?: string
}

export interface SkillCatalogSource {
  id: string
  kind: SkillSourceKind
  scope: SkillScope
  rootPath: string
  enabled: boolean
  readOnly: boolean
  displayName: string
}

export interface SkillCatalogDiagnostic {
  code: string
  severity: SkillDiagnosticSeverity
  message: string
  sourceId?: string
  path?: string
  entryId?: string
}

export interface SkillCatalogEntry {
  /** 来源 ID 与包相对路径组成的稳定限定标识。 */
  id: string
  name: string
  /** 名称冲突时包含来源前缀；名称唯一时与 name 相同。 */
  displayName: string
  description: string
  shortDescription?: string
  source: SkillCatalogSource
  scope: SkillScope
  enabled: boolean
  /** Source, product policy, and dependency preflight must all allow invocation. */
  callable: boolean
  readOnly: boolean
  promptVisible: boolean
  workingDirectory: string
  packagePath: string
  manifestPath: string
  metadataPath?: string
  /** Raw `agents/openai.yaml`, retained so unknown Codex metadata is never discarded. */
  metadataContent?: string
  contentHash?: string
  /** SSH 项目的 SKILL.md 正文随运行快照携带，Worker 不重复建立 SSH 连接。 */
  content?: string
  dependencies: SkillDependency[]
  dependencyStatus: SkillDependencyStatus[]
  policy?: SkillPolicy
  interface?: SkillInterfaceMetadata
}

export interface SkillCatalogSnapshot {
  version: number
  revision: string
  generatedAt: number
  entries: SkillCatalogEntry[]
  diagnostics: SkillCatalogDiagnostic[]
}

export interface SkillCatalogRequest {
  workingFolder?: string
  forceRefresh?: boolean
  /** Names exposed to this request; used to preflight `dependencies.tools[].type: tool`. */
  availableTools?: string[]
  /** Connected MCP server IDs exposed to this request; never triggers a connection attempt. */
  mcpServers?: string[]
}

export interface SkillSourceRegistration {
  id: string
  kind: SkillSourceKind
  rootPath: string
  enabled: boolean
  readOnly: boolean
  displayName: string
}

export interface SkillSourceDiscoveryReport {
  sources: SkillCatalogSource[]
  diagnostics: SkillCatalogDiagnostic[]
  detectedAt: number
  fingerprint: string
}

export interface SkillForkRequest {
  entryId: string
  targetName: string
}

export interface SkillForkResult {
  success: boolean
  entry?: SkillCatalogEntry
  error?: string
}
