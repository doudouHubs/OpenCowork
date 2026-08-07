import type { ToolHandler } from './tool-types'
import { toolRegistry } from '../agent/tool-registry'
import { ipcClient } from '../ipc/ipc-client'
import { encodeToolError } from './tool-result-format'
import type { ToolDefinition } from '../api/types'
import type { SkillCatalogSnapshot } from '../../../../shared/skill-catalog-types'
import { getCallableSkills, getPromptVisibleSkills } from './skill-catalog'

type SkillMeta = { name: string; description: string }

let registeredSkills: SkillMeta[] = []
let registeredSkillSignature = ''

export function getRegisteredSkills(): SkillMeta[] {
  return registeredSkills.slice()
}

/**
 * 全局注册表只负责让旧界面在启动时可用；真正的 Agent 调用会用请求快照替换它。
 * 这样项目技能和 SSH 技能不会污染其它会话，同时同名包仍可用限定 ID 精确调用。
 */
export function applyRequestSkillCatalog(
  toolDefs: readonly ToolDefinition[],
  catalog: SkillCatalogSnapshot | undefined
): ToolDefinition[] {
  if (!catalog) return [...toolDefs]
  const withoutSkill = toolDefs.filter((tool) => tool.name !== 'Skill')
  const skillDefinition = createRequestSkillDefinition(catalog)
  return skillDefinition ? [...withoutSkill, skillDefinition] : withoutSkill
}

export function buildSkillCatalogReminder(catalog: SkillCatalogSnapshot | undefined): string | null {
  const skills = getPromptVisibleSkills(catalog)
  if (skills.length === 0) return null

  return [
    '<system-reminder>',
    'Available Skills:',
    `- Available Skills: ${skills.length}`,
    ...skills.map(
      (skill) =>
        `  - ${skill.displayName} [id: ${skill.id}]: ${normalizePromptText(skill.description)}`
    ),
    '  Reminder: If the request matches a listed skill, call the Skill tool first using its exact id.',
    '</system-reminder>'
  ].join('\n')
}

function createRequestSkillDefinition(catalog: SkillCatalogSnapshot): ToolDefinition | null {
  const callableSkills = getCallableSkills(catalog)
  if (callableSkills.length === 0) return null
  const availableSkillNames = getUniqueLegacySkillNames(catalog, callableSkills)
  const availableSkillIds = [...new Set([...callableSkills.map((skill) => skill.id), ...availableSkillNames])]
    .sort((left, right) => left.localeCompare(right))
  // `allow_implicit_invocation: false` items deliberately stay out of this text. Their IDs
  // remain in the schema enum so an explicit `[Skill: <id>]` user request can still invoke them.
  const skillList = getPromptVisibleSkills(catalog)
    .map(
      (skill) =>
        `- ${skill.displayName} [id: ${skill.id}]: ${normalizePromptText(skill.description)}`
    )
    .join('\n')

  return {
    name: 'Skill',
    description: `Load a skill by its exact qualified id to get the complete SKILL.md instructions for this run. The catalog is immutable for the current request; do not substitute a same-named skill from another source.

Only use the Skill tool when the user's request clearly matches a listed skill, or when the user explicitly asks for one. Read the returned instructions completely before taking task actions.

For compatibility with older user messages, a bare skill name is accepted only when it identifies exactly one catalog entry. Prefer the qualified id whenever one is available.

Currently available skills:
${skillList || '- No skill allows implicit invocation. Use an exact id only when the user explicitly requests it.'}`,
    inputSchema: {
      type: 'object',
      properties: {
        SkillName: {
          type: 'string',
          description: 'A qualified skill id, or a bare name that uniquely identifies one catalog entry.',
          enum: availableSkillIds
        }
      },
      required: ['SkillName']
    }
  }
}

/**
 * 旧聊天消息使用 `[Skill: name]`，而新目录使用 source-qualified ID。只有整个快照中
 * 名称唯一时才暴露裸名，既保住历史消息可执行，又不让重名包被静默选错。
 */
function getUniqueLegacySkillNames(
  catalog: SkillCatalogSnapshot,
  callableSkills: readonly { name: string }[]
): string[] {
  const nameCounts = new Map<string, number>()
  for (const entry of catalog.entries) {
    const normalized = entry.name.trim().toLocaleLowerCase()
    if (normalized) {
      nameCounts.set(normalized, (nameCounts.get(normalized) ?? 0) + 1)
    }
  }
  return callableSkills
    .map((skill) => skill.name.trim())
    .filter((name) => nameCounts.get(name.toLocaleLowerCase()) === 1)
}

function normalizePromptText(value: string): string {
  return value.replace(/\s+/g, ' ').trim() || 'No description provided.'
}

function normalizeSkills(skills: SkillMeta[]): SkillMeta[] {
  return skills
    .map((skill) => ({
      name: String(skill.name ?? '').trim(),
      description: String(skill.description ?? '').trim()
    }))
    .filter((skill) => skill.name)
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }))
}

function buildSkillSignature(skills: SkillMeta[]): string {
  return JSON.stringify(skills)
}

async function loadRegisteredSkills(): Promise<SkillMeta[] | null> {
  try {
    const result = await ipcClient.invoke('skills:list')
    return Array.isArray(result) ? (result as SkillMeta[]) : []
  } catch (err) {
    console.error('[Skills] Failed to load skills from IPC:', err)
    return null
  }
}

export async function refreshSkillTools(): Promise<void> {
  const nextSkills = await loadRegisteredSkills()
  if (!nextSkills) {
    if (!toolRegistry.has('Skill')) {
      toolRegistry.register(createSkillHandler())
    }
    return
  }

  const normalizedSkills = normalizeSkills(nextSkills)
  const nextSignature = buildSkillSignature(normalizedSkills)
  if (nextSignature === registeredSkillSignature && toolRegistry.has('Skill')) return

  registeredSkills = normalizedSkills
  registeredSkillSignature = nextSignature
  toolRegistry.register(createSkillHandler())
}

function buildSkillDescription(): string {
  const skillList =
    registeredSkills.length > 0
      ? [
          '',
          'Currently available skills:',
          ...registeredSkills.map((skill) => `- ${skill.name}: ${skill.description}`)
        ].join('\n')
      : '\n\nNo skills are currently installed.'

  return `Load a skill by name to get detailed instructions or domain knowledge for a specialized task. Returns the full content of the skill's SKILL.md file as context.

You have access to **Skills** — curated guides for specific workflows.
Only use the Skill tool when the user's request clearly matches a listed skill, or when the user explicitly asks for a skill.
Do not call Skill for ordinary coding, file editing, searching, debugging, or repository navigation requests unless a listed skill is obviously the best fit.

### How to use Skills
1. **Match carefully**: Use a skill only when the request clearly aligns with one of the available skills in the session context.
2. **Load first when relevant**: If a listed skill is clearly applicable, call the Skill tool before other tools.
3. **Read carefully**: After loading, read the Skill's content thoroughly before taking any action.
4. **Follow strictly**: Execute the Skill's instructions step-by-step. Do NOT skip steps, reorder them, or substitute your own approach.
5. **Retry on failure**: If a Skill's script fails, fix the issue and re-run the same script command when appropriate.
6. If the user's message begins with "[Skill: <name>]", immediately call that Skill as your first action.${skillList}`
}

function createSkillHandler(): ToolHandler {
  const availableSkillNames = registeredSkills.map((skill) => skill.name)

  return {
    definition: {
      name: 'Skill',
      description: buildSkillDescription(),
      inputSchema: {
        type: 'object',
        properties: {
          SkillName: {
            type: 'string',
            description: 'The name of the skill to load. Must match one of the available skills.',
            ...(availableSkillNames.length > 0 ? { enum: availableSkillNames } : {})
          }
        },
        required: ['SkillName']
      }
    },
    execute: async (input) => {
      const skillName = input.SkillName as string
      if (!skillName) {
        return encodeToolError('SkillName is required')
      }
      return encodeToolError('Skill executes in the .NET Native Worker and is unavailable through the renderer boundary.')
    },
    requiresApproval: () => false
  }
}

/**
 * Load available skills from ~/agents/skills/ via IPC,
 * then register the Skill tool with a stable description.
 *
 * This is async because it reads skill metadata via IPC from the main process.
 * Similar pattern to registerBuiltinSubAgents().
 */
export async function registerSkillTools(): Promise<void> {
  await refreshSkillTools()
}
