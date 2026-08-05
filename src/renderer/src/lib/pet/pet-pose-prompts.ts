import { PET_POSE_KEYS, type PetPoseKey } from '../../../../shared/pet-atlas'

export { PET_POSE_KEYS }
export type { PetPoseKey }

export type PetBackgroundMode = 'transparent' | 'green-screen'

const STYLE_SUFFIX =
  ' Simple flat 2D sticker style with soft cel shading and a clean thin dark outline, matching a kawaii sticker set. The exact same character design, colors and accessories in every image.'

const COMPOSITION_SUFFIX =
  ' Keep the complete character large and tightly framed, with only a thin safe margin around it. Do not crop any body part, accessory, prop, effect or outline.'

const BACKGROUND_SUFFIX: Record<PetBackgroundMode, string> = {
  transparent:
    ' True alpha-channel transparent background, no white die-cut border, no background pattern, no text, no ground shadow.',
  'green-screen':
    ' Perfectly uniform solid chroma-key green (#00FF00) background covering the entire canvas. Use no gradient, texture, checkerboard, scenery, floor, cast shadow or green spill. Do not use green anywhere on the character, accessories or outline. No text.'
}

const POSE_PROMPTS: Record<PetPoseKey, string> = {
  idle: 'full body, side profile view standing calmly, facing right, relaxed content expression.',
  walk:
    'full body, side profile view walking to the right in a natural gait, preserving the character\'s natural limb count.',
  sleep:
    'full body, side view, lying down flat on its belly on the ground sleeping peacefully, eyes closed, legs tucked.',
  beg: 'full body, side view facing right, sitting up on its hind legs, front paws raised together begging for food, looking up with big pleading round eyes, mouth slightly open.',
  eat: 'full body, side profile view facing right, happily munching a fresh green leaf held in its mouth, cheeks puffed while chewing.',
  munch:
    'full body, side profile view facing right, happily eating a slice of red watermelon with green rind held in its front paws, cheeks puffed while chewing, eyes happy.',
  bathe:
    'sitting inside a small round wooden bathtub full of white foam bubbles, only its head and front paws visible above the foam, relaxed happy expression, a few bubbles floating around.',
  soak: 'relaxing inside a round wooden hot-spring bathtub, water up to its chest, a small orange mandarin fruit resting on top of its head, eyes closed in pure bliss, faint white steam wisps rising from the water.',
  swim: 'side profile view facing right, swimming leisurely in water, body half submerged with a gentle blue water ripple around it, front paws paddling, calm relaxed expression.',
  zen: 'full body, side view facing right, sitting upright completely still in a calm zen meditative pose, eyes half closed and serene, a tiny yellow bird perched on top of its head.',
  play: 'full body, side view facing right, jumping joyfully in mid-air with all four legs off the ground, happy open-mouth smile, sparkles of joy.',
  held: 'full body, front view, hanging in mid-air as if gently picked up by the scruff, hind legs dangling straight down, wide surprised round eyes.'
}

export type PetActionPhasePlanMode = 'whole-action' | 'bounded-transition' | 'open-transition'

export interface PetActionPhasePlan {
  sequenceRule: string
  cellInstructions: readonly string[]
}

interface PetWalkGaitPhase {
  name: string
  instruction: string
}

/**
 * 侧视四足动物最容易被模型画成多张互不相关的“走路海报”。
 * 这里固定对角支撑顺序，给序列图每一格一个可追溯的步态位置，避免腿在相邻帧交换、消失或瞬移。
 */
const WALK_GAIT_PHASES: readonly PetWalkGaitPhase[] = [
  {
    name: 'first support phase',
    instruction:
      'For a quadruped, the left-front leg and right-hind leg are the planted diagonal support pair, while the right-front leg and left-hind leg are distinct swing legs moving forward. For a biped, the left foot is planted and the right foot swings forward. Keep planted feet on the shared baseline.'
  },
  {
    name: 'first passing phase',
    instruction:
      'The swinging limbs pass beneath the torso while body weight transfers forward. Preserve the canonical limb count and left-versus-right limb identity; do not cross, merge, duplicate or remove a leg.'
  },
  {
    name: 'second support phase',
    instruction:
      'For a quadruped, the right-front leg and left-hind leg are the planted diagonal support pair, while the left-front leg and right-hind leg are distinct swing legs moving forward. For a biped, the right foot is planted and the left foot swings forward. Keep planted feet on the shared baseline.'
  },
  {
    name: 'return passing phase',
    instruction:
      'The former support limbs pass beneath the torso as weight transfers back toward the first support phase. Keep the torso level and preserve the canonical limb count and each leg identity.'
  }
]

function buildWholeWalkCycleCellInstruction(
  frameIndex: number,
  frameCount: number,
  loop: boolean
): string {
  // 循环序列按 i / N 采样，绝不把终点重复画成起点；最后一格才能自然接回第一格。
  const cyclePosition = loop
    ? (frameIndex / frameCount) * WALK_GAIT_PHASES.length
    : (frameIndex / Math.max(frameCount - 1, 1)) * (WALK_GAIT_PHASES.length - 1)
  const phaseIndex = Math.min(Math.floor(cyclePosition), WALK_GAIT_PHASES.length - 1)
  const phase = WALK_GAIT_PHASES[phaseIndex]
  const nextPhase = WALK_GAIT_PHASES[(phaseIndex + 1) % WALK_GAIT_PHASES.length]
  const transition = cyclePosition - Math.floor(cyclePosition)

  if (transition < 0.01 || (!loop && phaseIndex === WALK_GAIT_PHASES.length - 1)) {
    return `Cell ${frameIndex + 1}: show the ${phase.name} anchor. ${phase.instruction}`
  }

  return `Cell ${frameIndex + 1}: move ${Math.round(transition * 100)}% from ${phase.name} toward ${nextPhase.name}. ${phase.instruction} Do not skip directly to the next anchor.`
}

function buildBoundedWalkTransitionCellInstruction(
  frameIndex: number,
  frameCount: number,
  hasNextBoundary: boolean
): string {
  const progress = Math.round(((frameIndex + 1) / (frameCount + 1)) * 100)
  return hasNextBoundary
    ? `Cell ${frameIndex + 1}: occupy the ${progress}% intermediate gait moment between the preceding and fixed next boundary. Continue the observed diagonal support order; do not restart at a generic mid-stride pose.`
    : `Cell ${frameIndex + 1}: advance the next evenly spaced gait subphase after the preceding boundary. Continue the observed diagonal support order without restarting the walk cycle.`
}

/**
 * 为一次性生成的序列图提供动作相位计划。当前只有 walk 需要显式运动学约束，
 * 其他动作继续沿用自由的连续动作描述，避免把不适用的四足规则误套到泡澡、吃饭等动作上。
 */
export function buildPetActionPhasePlan(args: {
  pose: PetPoseKey
  frameCount: number
  loop: boolean
  mode: PetActionPhasePlanMode
  hasNextBoundary: boolean
}): PetActionPhasePlan | null {
  if (args.pose !== 'walk' || args.frameCount < 2) return null

  const cellInstructions = Array.from({ length: args.frameCount }, (_, frameIndex) =>
    args.mode === 'whole-action'
      ? buildWholeWalkCycleCellInstruction(frameIndex, args.frameCount, args.loop)
      : buildBoundedWalkTransitionCellInstruction(
          frameIndex,
          args.frameCount,
          args.hasNextBoundary
        )
  )

  return {
    sequenceRule:
      'Mandatory walk mechanics: preserve the canonical character\'s natural limb count. For quadrupeds, retain stable left-front, right-front, left-hind and right-hind identities and alternate diagonal support pairs in order. For bipeds, alternate the grounded foot and swinging foot in order. In every case, keep planted feet on one baseline, transfer body weight smoothly, and never swap sides, teleport a leg, add a limb, remove a limb or make the legs cross.',
    cellInstructions
  }
}

export function buildPetPosePrompt(
  pose: PetPoseKey,
  subject: string,
  backgroundMode: PetBackgroundMode = 'transparent'
): string {
  const trimmed = subject.trim() || 'capybara'
  return `A cute chibi cartoon ${trimmed} mascot character, ${POSE_PROMPTS[pose]}${STYLE_SUFFIX}${COMPOSITION_SUFFIX}${BACKGROUND_SUFFIX[backgroundMode]}`
}

/**
 * Edit-style prompt used when the user supplies a reference image: the image
 * pins the character design, the prompt only changes the pose.
 */
export function buildPetPosePromptFromReference(
  pose: PetPoseKey,
  subject: string,
  backgroundMode: PetBackgroundMode = 'transparent'
): string {
  const subjectNote = subject.trim() ? ` The character is: ${subject.trim()}.` : ''
  return `Keep the exact same character design, art style, colors and accessories as the reference image.${subjectNote} Change only the pose: the character is now shown ${POSE_PROMPTS[pose]}${COMPOSITION_SUFFIX}${BACKGROUND_SUFFIX[backgroundMode]}`
}
