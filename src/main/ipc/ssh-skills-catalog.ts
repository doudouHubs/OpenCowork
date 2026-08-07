import { createHash } from 'crypto'
import * as path from 'path'
import type {
  SkillCatalogDiagnostic,
  SkillCatalogEntry,
  SkillCatalogSnapshot,
  SkillDependency,
  SkillDependencyStatus,
  SkillInterfaceMetadata,
  SkillPolicy,
  SkillSourceKind
} from '../../shared/skill-catalog-types'

const SKILL_FILE_NAME = 'SKILL.md'
const OPENAI_METADATA_RELATIVE_PATH = 'agents/openai.yaml'
const MAX_SKILL_DIRECTORY_DEPTH = 6
const MAX_SKILL_DIRECTORIES_PER_ROOT = 2_000
const MAX_SKILL_ENTRIES_PER_ROOT = 20_000
const PROJECT_SKILL_ROOTS = [
  { relativePath: '.codex/skills', displayName: 'SSH Codex project skills' },
  { relativePath: '.agents/skills', displayName: 'SSH project skills' }
] as const

type RemoteDirectoryEntry = {
  name: string
  path: string
  type: 'file' | 'directory' | 'symlink'
}

type RemoteDirectoryResult = {
  success: boolean
  entries?: RemoteDirectoryEntry[] | null
  hasMore?: boolean | null
  nextCursor?: string | null
  error?: string | null
}

type RemoteFileResult = {
  success: boolean
  content?: string | null
  path?: string | null
  error?: string | null
}

export type SshSkillCatalogRequest = {
  connectionId: string
  workingFolder?: string
  availableTools?: string[]
  mcpServers?: string[]
}

export type SshSkillCatalogTransport = {
  resolvePath: (inputPath: string) => Promise<string>
  listDirectory: (inputPath: string, cursor?: string) => Promise<RemoteDirectoryResult>
  readFile: (inputPath: string) => Promise<RemoteFileResult>
}

type ParsedSkillMetadata = {
  dependencies: SkillDependency[]
  policy?: SkillPolicy
  interface?: SkillInterfaceMetadata
}

/**
 * 远端技能只能通过现有 SSH/SFTP 所有者读取：不在 Renderer 建立第二套连接，
 * 也不把远端包复制到本机。正文进入本次运行快照，后续 Worker 无需再触碰 SSH 凭据。
 */
export async function buildSshProjectSkillCatalog(
  args: SshSkillCatalogRequest,
  transport: SshSkillCatalogTransport
): Promise<SkillCatalogSnapshot> {
  const diagnostics: SkillCatalogDiagnostic[] = []
  const generatedAt = Date.now()
  const workingFolder = args.workingFolder?.trim()
  if (!workingFolder) {
    return createSnapshot([], diagnostics, generatedAt)
  }

  let resolvedWorkingFolder: string
  try {
    resolvedWorkingFolder = await transport.resolvePath(workingFolder)
  } catch (error) {
    diagnostics.push({
      code: 'ssh-project-root-unavailable',
      severity: 'warning',
      message: `Unable to resolve remote project root: ${errorMessage(error)}`,
      path: workingFolder
    })
    return createSnapshot([], diagnostics, generatedAt)
  }

  const projectDirectories = await findRemoteProjectDirectories(resolvedWorkingFolder, transport)
  const projectRoot = projectDirectories[0] ?? resolvedWorkingFolder
  const entries: SkillCatalogEntry[] = []
  const seenEntryIds = new Set<string>()

  for (const directory of projectDirectories) {
    for (const rootDefinition of PROJECT_SKILL_ROOTS) {
      const skillsRoot = path.posix.join(directory, rootDefinition.relativePath)
      const sourceRelativePath = path.posix.relative(projectRoot, skillsRoot)
      const source = {
        id: `codex-ssh-project:${args.connectionId}:${skillsRoot}`,
        kind: 'codex-ssh-project' as SkillSourceKind,
        scope: 'repo' as const,
        rootPath: skillsRoot,
        enabled: true,
        readOnly: true,
        displayName: `${rootDefinition.displayName} (${sourceRelativePath || rootDefinition.relativePath})`
      }
      const skillFiles = await findSkillFiles(skillsRoot, transport, diagnostics, source.id)

      for (const skillPath of skillFiles) {
        const entry = await readSkillEntry({
          skillPath,
          skillsRoot,
          source,
          availableTools: args.availableTools ?? [],
          mcpServers: args.mcpServers ?? [],
          transport,
          diagnostics
        })
        if (entry && seenEntryIds.add(entry.id)) entries.push(entry)
      }
    }
  }

  entries.sort((left, right) => left.id.localeCompare(right.id))
  applyDisplayNames(entries)
  return createSnapshot(entries, diagnostics, generatedAt)
}

async function findRemoteProjectDirectories(
  workingFolder: string,
  transport: SshSkillCatalogTransport
): Promise<string[]> {
  const ancestors: string[] = []
  let current = path.posix.normalize(workingFolder)

  while (true) {
    ancestors.push(current)
    if (await hasRemoteGitMarker(current, transport)) {
      // Codex 默认以 .git 作为项目边界，项目根到 cwd 的每一级都可能提供
      // .codex/skills 或 .agents/skills；根外目录不能参与当前 SSH 会话的目录快照。
      return ancestors.reverse()
    }

    const parent = path.posix.dirname(current)
    if (parent === current) {
      // 没有 Git 项目边界时，Codex 只把 cwd 当作项目范围。
      return [workingFolder]
    }
    current = parent
  }
}

async function hasRemoteGitMarker(
  directory: string,
  transport: SshSkillCatalogTransport
): Promise<boolean> {
  const seenCursors = new Set<string>()
  let cursor: string | undefined

  do {
    const result = await transport.listDirectory(directory, cursor)
    if (!result.success) return false
    if (
      (result.entries ?? []).some(
        (entry) =>
          entry.name === '.git' && (entry.type === 'directory' || entry.type === 'file')
      )
    ) {
      return true
    }

    const nextCursor = result.hasMore ? result.nextCursor ?? undefined : undefined
    if (!nextCursor || seenCursors.has(nextCursor)) return false
    seenCursors.add(nextCursor)
    cursor = nextCursor
  } while (cursor)

  return false
}

async function findSkillFiles(
  root: string,
  transport: SshSkillCatalogTransport,
  diagnostics: SkillCatalogDiagnostic[],
  sourceId: string
): Promise<string[]> {
  const files: string[] = []
  const visited = new Set<string>()
  let scannedEntries = 0
  let directoryLimitReported = false
  let entryLimitReported = false
  let depthLimitReported = false

  const visit = async (directory: string, depth: number): Promise<void> => {
    if (visited.has(directory)) return
    if (visited.size >= MAX_SKILL_DIRECTORIES_PER_ROOT) {
      if (!directoryLimitReported) {
        directoryLimitReported = true
        diagnostics.push({
          code: 'ssh-skill-directory-limit',
          severity: 'warning',
          message: 'Remote skill discovery reached its directory limit and was stopped.',
          sourceId,
          path: directory
        })
      }
      return
    }
    visited.add(directory)

    const seenCursors = new Set<string>()
    let cursor: string | undefined
    while (true) {
      const result = await transport.listDirectory(directory, cursor)
      if (!result.success) {
        // 缺少候选根是正常状态；权限、连接等其它错误仍要留下诊断，避免把不可读来源
        // 静默伪装成“没有技能”。
        if (depth > 0 || !isRemotePathMissing(result.error)) {
          diagnostics.push({
            code: 'ssh-skill-directory-unavailable',
            severity: 'warning',
            message: result.error ?? `Unable to read remote skill directory: ${directory}`,
            sourceId,
            path: directory
          })
        }
        return
      }

      for (const entry of result.entries ?? []) {
        scannedEntries += 1
        if (scannedEntries > MAX_SKILL_ENTRIES_PER_ROOT) {
          if (!entryLimitReported) {
            entryLimitReported = true
            diagnostics.push({
              code: 'ssh-skill-entry-limit',
              severity: 'warning',
              message: 'Remote skill discovery reached its entry limit and was stopped.',
              sourceId,
              path: entry.path
            })
          }
          return
        }
        if (entry.name === SKILL_FILE_NAME && entry.type === 'file') {
          files.push(entry.path)
          continue
        }
        // Codex 不递归隐藏子目录；技能根本身仍可位于 .codex/.agents 下。
        if (entry.type === 'directory' && entry.name.startsWith('.')) {
          continue
        }
        // 不跟随符号链接，防止项目树把扫描引向任意目录或形成循环。
        if (entry.type === 'directory' && depth < MAX_SKILL_DIRECTORY_DEPTH) {
          await visit(entry.path, depth + 1)
        } else if (entry.type === 'directory' && !depthLimitReported) {
          depthLimitReported = true
          diagnostics.push({
            code: 'ssh-skill-depth-limit',
            severity: 'warning',
            message: 'Remote skill discovery reached its depth limit; deeper directories were ignored.',
            sourceId,
            path: entry.path
          })
        }
      }
      if (!result.hasMore) return

      const nextCursor = result.nextCursor ?? undefined
      if (!nextCursor || seenCursors.has(nextCursor)) {
        diagnostics.push({
          code: 'ssh-skill-pagination-invalid',
          severity: 'warning',
          message: 'Remote skill directory pagination returned an invalid or repeated cursor.',
          sourceId,
          path: directory
        })
        return
      }
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
  }

  await visit(root, 0)
  return [...new Set(files)].sort((left, right) => left.localeCompare(right))
}

async function readSkillEntry(args: {
  skillPath: string
  skillsRoot: string
  source: SkillCatalogEntry['source']
  availableTools: string[]
  mcpServers: string[]
  transport: SshSkillCatalogTransport
  diagnostics: SkillCatalogDiagnostic[]
}): Promise<SkillCatalogEntry | null> {
  const skillResult = await args.transport.readFile(args.skillPath)
  if (!skillResult.success || typeof skillResult.content !== 'string') {
    args.diagnostics.push({
      code: 'ssh-skill-read-failed',
      severity: 'warning',
      message: skillResult.error ?? `Unable to read ${SKILL_FILE_NAME}`,
      sourceId: args.source.id,
      path: args.skillPath
    })
    return null
  }

  const packagePath = path.posix.dirname(args.skillPath)
  const relativePackagePath = path.posix.relative(args.skillsRoot, packagePath) || '.'
  if (
    relativePackagePath === '..' ||
    relativePackagePath.startsWith('../') ||
    path.posix.isAbsolute(relativePackagePath)
  ) {
    args.diagnostics.push({
      code: 'ssh-skill-path-outside-root',
      severity: 'warning',
      message: 'Ignored a skill path outside the remote project skill root.',
      sourceId: args.source.id,
      path: args.skillPath
    })
    return null
  }

  const metadataPath = path.posix.join(packagePath, OPENAI_METADATA_RELATIVE_PATH)
  const metadataResult = await args.transport.readFile(metadataPath)
  const metadata = metadataResult.success && typeof metadataResult.content === 'string'
    ? parseSkillMetadata(metadataResult.content)
    : { dependencies: [] }
  const dependencies = metadata.dependencies
  const dependencyStatus = resolveDependencyStatus(
    dependencies,
    args.availableTools,
    args.mcpServers
  )
  const productCompatible = isCodexCompatible(metadata.policy)
  const callable =
    productCompatible && dependencyStatus.every((status) => status.available || !status.blocking)
  const name = readSkillName(skillResult.content, path.posix.basename(packagePath))
  const description = readSkillDescription(skillResult.content) ?? ''
  const id = `${args.source.id}:${relativePackagePath.replace(/\\/g, '/')}`

  if (!productCompatible) {
    args.diagnostics.push({
      code: 'ssh-skill-product-incompatible',
      severity: 'warning',
      message: `Skill is restricted to products that are not Codex-compatible: ${metadata.policy?.products.join(', ')}`,
      sourceId: args.source.id,
      entryId: id,
      path: metadataPath
    })
  }
  if (dependencyStatus.some((status) => status.blocking && !status.available)) {
    args.diagnostics.push({
      code: 'ssh-skill-dependency-unavailable',
      severity: 'error',
      message:
        'One or more required remote skill dependencies are unavailable; no installation, MCP connection, or permission escalation was attempted.',
      sourceId: args.source.id,
      entryId: id,
      path: metadataPath
    })
  }

  return {
    id,
    name,
    displayName: name,
    description,
    source: args.source,
    scope: 'repo',
    // SSH 项目根只读但始终已挂载；依赖或产品策略不满足时由 callable 单独表达，
    // 避免 UI 把“来源已关闭”和“技能暂不可调用”混为一谈。
    enabled: true,
    callable,
    readOnly: true,
    promptVisible: callable && metadata.policy?.allowImplicitInvocation !== false,
    workingDirectory: packagePath,
    packagePath,
    manifestPath: args.skillPath,
    ...(metadataResult.success ? { metadataPath } : {}),
    ...(typeof metadataResult.content === 'string' ? { metadataContent: metadataResult.content } : {}),
    contentHash: hashContent(`${skillResult.content}\0${metadataResult.content ?? ''}`),
    content: skillResult.content,
    dependencies,
    dependencyStatus,
    ...(metadata.policy ? { policy: metadata.policy } : {}),
    ...(metadata.interface ? { interface: metadata.interface } : {})
  }
}

function parseSkillMetadata(raw: string): ParsedSkillMetadata {
  const dependencies: SkillDependency[] = []
  let allowImplicitInvocation: boolean | undefined
  let inDependencies = false
  let inTools = false
  let inPolicy = false
  let inPolicyProducts = false
  let inInterface = false
  let currentDependency: Partial<SkillDependency> | null = null
  const products: string[] = []
  const interfaceMetadata: SkillInterfaceMetadata = {}

  const commitDependency = (): void => {
    if (!currentDependency?.value) return
    dependencies.push({
      kind: normalizeDependencyKind(currentDependency.kind),
      value: currentDependency.value,
      ...(currentDependency.description ? { description: currentDependency.description } : {}),
      ...(currentDependency.transport ? { transport: currentDependency.transport } : {}),
      ...(currentDependency.command ? { command: currentDependency.command } : {}),
      ...(currentDependency.url ? { url: currentDependency.url } : {})
    })
    currentDependency = null
  }

  for (const rawLine of raw.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.replace(/\t/g, '  ')
    const indent = line.length - line.trimStart().length
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (indent === 0 && trimmed === 'dependencies:') {
      commitDependency()
      inDependencies = true
      inTools = false
      inPolicy = false
      inPolicyProducts = false
      inInterface = false
      continue
    }
    if (indent === 0 && trimmed === 'policy:') {
      commitDependency()
      inDependencies = false
      inTools = false
      inPolicy = true
      inPolicyProducts = false
      inInterface = false
      continue
    }
    if (indent === 0 && trimmed === 'interface:') {
      commitDependency()
      inDependencies = false
      inTools = false
      inPolicy = false
      inPolicyProducts = false
      inInterface = true
      continue
    }
    if (indent === 0) {
      commitDependency()
      inDependencies = false
      inTools = false
      inPolicy = false
      inPolicyProducts = false
      inInterface = false
      continue
    }

    if (inDependencies && indent <= 2 && trimmed === 'tools:') {
      inTools = true
      continue
    }
    if (inTools && trimmed.startsWith('- ')) {
      commitDependency()
      currentDependency = {}
      assignYamlProperty(currentDependency, trimmed.slice(2))
      continue
    }
    if (inTools && currentDependency) {
      assignYamlProperty(currentDependency, trimmed)
      continue
    }
    if (inPolicy) {
      const match = /^allow_implicit_invocation:\s*(.+)$/.exec(trimmed)
      if (match) {
        const value = unquoteYamlScalar(match[1]).toLowerCase()
        if (value === 'true') allowImplicitInvocation = true
        if (value === 'false') allowImplicitInvocation = false
        continue
      }
      const productsMatch = /^products:\s*(.*)$/.exec(trimmed)
      if (productsMatch) {
        inPolicyProducts = true
        const inlineProducts = productsMatch[1].trim()
        if (inlineProducts.startsWith('[') && inlineProducts.endsWith(']')) {
          for (const product of inlineProducts.slice(1, -1).split(',')) {
            const normalized = unquoteYamlScalar(product)
            if (normalized) products.push(normalized)
          }
          inPolicyProducts = false
        }
        continue
      }
      if (inPolicyProducts && trimmed.startsWith('- ')) {
        const product = unquoteYamlScalar(trimmed.slice(2))
        if (product) products.push(product)
      } else if (inPolicyProducts && indent <= 2) {
        inPolicyProducts = false
      }
    }
    if (inInterface) {
      assignInterfaceProperty(interfaceMetadata, trimmed)
    }
  }
  commitDependency()

  return {
    dependencies,
    ...(allowImplicitInvocation === undefined && products.length === 0
      ? {}
      : { policy: { allowImplicitInvocation, products } }),
    ...(Object.keys(interfaceMetadata).length > 0 ? { interface: interfaceMetadata } : {})
  }
}

function assignYamlProperty(target: Partial<SkillDependency>, expression: string): void {
  const match = /^(type|value|description|transport|command|url):\s*(.*)$/.exec(expression)
  if (!match) return
  const value = unquoteYamlScalar(match[2])
  if (match[1] === 'type') target.kind = normalizeDependencyKind(value)
  if (match[1] === 'value') target.value = value
  if (match[1] === 'description') target.description = value
  if (match[1] === 'transport') target.transport = value
  if (match[1] === 'command') target.command = value
  if (match[1] === 'url') target.url = value
}

function assignInterfaceProperty(target: SkillInterfaceMetadata, expression: string): void {
  const match =
    /^(display_name|short_description|icon_small|icon_large|brand_color|default_prompt):\s*(.*)$/.exec(
      expression
    )
  if (!match) return
  const fieldByYamlKey: Record<string, keyof SkillInterfaceMetadata> = {
    display_name: 'displayName',
    short_description: 'shortDescription',
    icon_small: 'iconSmall',
    icon_large: 'iconLarge',
    brand_color: 'brandColor',
    default_prompt: 'defaultPrompt'
  }
  target[fieldByYamlKey[match[1]]] = unquoteYamlScalar(match[2])
}

function normalizeDependencyKind(value: unknown): SkillDependency['kind'] {
  switch (String(value ?? '').trim().toLowerCase()) {
    case 'command':
      return 'command'
    case 'mcp':
      return 'mcp'
    case 'tool':
      return 'tool'
    default:
      return 'unknown'
  }
}

function resolveDependencyStatus(
  dependencies: SkillDependency[],
  availableTools: string[],
  mcpServers: string[]
): SkillDependencyStatus[] {
  const normalizeName = (value: string): string => value.trim().toLocaleLowerCase()
  const toolSet = new Set(availableTools.map(normalizeName))
  const mcpSet = new Set(mcpServers.map(normalizeName))
  return dependencies.map((dependency) => {
    const dependencyValue = normalizeName(dependency.value)
    const available =
      dependency.kind === 'mcp'
        ? mcpSet.has(dependencyValue) ||
          [...toolSet].some((toolName) => toolName.startsWith(`mcp__${dependencyValue}__`))
        : dependency.kind === 'tool'
          ? toolSet.has(dependencyValue)
          : false
    // 未识别的依赖不能被“当作可选项”放行，否则远端包会绕过本地目录的 fail-fast 策略。
    const blocking = true
    return {
      dependency,
      available,
      blocking,
      ...(available
        ? {}
        : {
            message:
              dependency.kind === 'command'
                ? `Remote command dependency cannot be preflighted automatically: ${dependency.value}`
                : dependency.kind === 'unknown'
                  ? `Unsupported dependency type cannot be preflighted safely: ${dependency.value}`
                : `Required ${dependency.kind} dependency is unavailable: ${dependency.value}`
          })
    }
  })
}

function isCodexCompatible(policy: SkillPolicy | undefined): boolean {
  if (!policy || policy.products.length === 0) return true
  // OpenCowork is intentionally emulating Codex skill semantics; a Codex-targeted package is
  // therefore compatible, while packages explicitly restricted to another product remain visible
  // in diagnostics instead of being silently reinterpreted as a local skill.
  return policy.products.some((product) => {
    const normalized = product.toLowerCase()
    return normalized === 'codex' || normalized === 'opencowork' || normalized === 'open-cowork'
  })
}

function readSkillName(raw: string, fallback: string): string {
  return readFrontmatterValue(raw, 'name') ?? fallback
}

function readSkillDescription(raw: string): string | undefined {
  const fromFrontmatter = readFrontmatterValue(raw, 'description')
  if (fromFrontmatter) return fromFrontmatter
  const body = stripFrontmatter(raw)
  const firstParagraph = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#'))
  return firstParagraph || undefined
}

function readFrontmatterValue(raw: string, key: string): string | undefined {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\s*\r?\n|$)/.exec(raw)
  if (!match) return undefined
  const value = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(match[1])?.[1]
  return value ? unquoteYamlScalar(value) : undefined
}

function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n)?/, '')
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '"' || first === "'") && first === last) {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function applyDisplayNames(entries: SkillCatalogEntry[]): void {
  const duplicateNames = new Set<string>()
  const names = new Set<string>()
  for (const entry of entries) {
    const key = entry.name.toLocaleLowerCase()
    if (names.has(key)) duplicateNames.add(key)
    names.add(key)
  }
  for (const entry of entries) {
    if (duplicateNames.has(entry.name.toLocaleLowerCase())) {
      entry.displayName = `${entry.name} (${entry.source.displayName})`
    }
  }
}

function createSnapshot(
  entries: SkillCatalogEntry[],
  diagnostics: SkillCatalogDiagnostic[],
  generatedAt: number
): SkillCatalogSnapshot {
  const revision = hashContent(
    JSON.stringify({
      entries: entries.map((entry) => ({
        id: entry.id,
        contentHash: entry.contentHash,
        enabled: entry.enabled,
        callable: entry.callable,
        promptVisible: entry.promptVisible
      })),
      diagnostics: diagnostics.map((diagnostic) => ({
        code: diagnostic.code,
        entryId: diagnostic.entryId,
        path: diagnostic.path
      }))
    })
  )
  return { version: 1, revision, generatedAt, entries, diagnostics }
}

function hashContent(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRemotePathMissing(error: string | null | undefined): boolean {
  return /\b(?:enoent|not found|no such file|ssh_fx_no_such_file)\b/i.test(error ?? '')
}
