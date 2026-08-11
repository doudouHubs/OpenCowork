import type { PetStudioFrameGeometry } from '@renderer/components/settings/pet/pet-studio-model'
import {
  getPetChromaKeyHex,
  type PetActionPhasePlan,
  type PetBackgroundMode,
  type PetChromaKeyColor
} from './pet-pose-prompts'
import type { PetActionSheetLayout } from '../../../../shared/pet-action-sheet'
import type { PetActionId } from '../../../../shared/pet-atlas'

function buildBackgroundRule(
  backgroundMode: PetBackgroundMode,
  chromaKeyColor?: PetChromaKeyColor,
  sequence = false
): string {
  if (backgroundMode === 'transparent') {
    return sequence
      ? 'Use a true alpha transparent background across every animation cell. No scenery, text, border, floor or shadow.'
      : 'Return one isolated character frame on a true alpha transparent background. No scenery, text, border, floor or shadow.'
  }

  const hex = getPetChromaKeyHex(chromaKeyColor)
  return sequence
    ? `Use a perfectly uniform ${hex} background across every animation cell. Do not use ${hex} on the character, accessories or outline. No scenery, text, floor or shadow.`
    : `Return one isolated character frame on a perfectly uniform ${hex} background. Do not use ${hex} on the character, accessories or outline. No scenery, text, floor or shadow.`
}

function geometryRule(geometry?: PetStudioFrameGeometry): string {
  if (!geometry) return ''
  const bounds = geometry.subjectBounds
  return ` Match the target canvas aspect ratio ${geometry.width}:${geometry.height}. Keep the visible character centered around x=${Math.round(bounds.x + bounds.width / 2)} and grounded near y=${bounds.y + bounds.height}; preserve the reference character's proportions without stretching.`
}

function instructionRule(instruction: string): string {
  return instruction.trim()
    ? ` Apply this requested visual change: ${instruction.trim()}.`
    : ' Preserve the current visual design without adding new accessories or changing species.'
}

function actionSheetGeometryRule(geometry?: PetStudioFrameGeometry): string {
  if (!geometry) return ''
  const bounds = geometry.subjectBounds
  return ` Within every cell, preserve the target character framing around x=${Math.round(bounds.x + bounds.width / 2)} and ground the feet near y=${bounds.y + bounds.height}; keep the body scale and proportions stable across all cells.`
}

export function buildPetActionSheetPrompt(args: {
  pose: PetActionId
  actionLabel?: string
  subject: string
  layout: PetActionSheetLayout
  actionDescription?: string
  hasPreviousFrame: boolean
  hasNextFrame: boolean
  closesLoop: boolean
  loop: boolean
  phasePlan?: PetActionPhasePlan | null
  backgroundMode: PetBackgroundMode
  chromaKeyColor?: PetChromaKeyColor
  geometry?: PetStudioFrameGeometry
}): string {
  const subject = args.subject.trim() || 'the pet'
  const actionLabel = args.actionLabel?.trim() || args.pose
  const actionDescription = args.actionDescription?.trim()
  const boundaryRule = args.hasNextFrame
    ? `Cell 1 must begin immediately after the preceding boundary and cell ${args.layout.frameCount} must arrive naturally at the fixed next boundary.${args.closesLoop ? ' The next boundary is the first frame of this looping action, so the final cell must close the loop without a jump.' : ''}`
    : args.hasPreviousFrame
      ? `Cell 1 must begin immediately after the preceding boundary, then advance through one smooth motion arc until cell ${args.layout.frameCount}.`
      : args.loop
        ? `Create one complete, smoothly looping motion arc from cell 1 through cell ${args.layout.frameCount}.`
        : `Create one clear non-looping motion arc from cell 1 through cell ${args.layout.frameCount}.`

  return [
    'Create one single sprite-sheet image for a desktop-pet animation sequence, not separate illustrations.',
    'The supplied references are ordered as canonical identity, preceding boundary, and next boundary; exact duplicate images may be supplied only once.',
    'The canonical identity controls face, silhouette, palette, materials and accessories. Boundary references control only the local motion endpoints.',
    `Arrange exactly ${args.layout.frameCount} equally sized animation cells in an invisible ${args.layout.columns}-column by ${args.layout.rows}-row grid, read left-to-right then top-to-bottom.`,
    'Each cell must show the complete same character at the next consecutive instant of one uninterrupted motion. Keep camera, facing direction, baseline, scale, line quality and lighting identical in every cell.',
    'Do not add numbers, captions, panel borders, dividers, checkerboards, contact-sheet labels or any visual grid. Keep every visible pixel at least 4% inside each invisible cell boundary, keep the complete character inside its own cell, and never overlap adjacent cells.',
    boundaryRule,
    `The action is "${actionLabel}" (action id: ${args.pose}) for ${subject}.`,
    args.phasePlan?.sequenceRule,
    args.phasePlan?.cellInstructions.length
      ? `Mandatory cell-by-cell phase schedule: ${args.phasePlan.cellInstructions.join(' ')}`
      : '',
    actionDescription
      ? args.phasePlan
        ? `Use this action-level direction only as a visual embellishment; it must not override the mandatory phase schedule: ${actionDescription}.`
        : `Follow this action-level direction across the entire sequence: ${actionDescription}.`
      : 'Use the named action as the action-level direction and keep it consistent across the sequence.',
    actionSheetGeometryRule(args.geometry),
    `Leave unused cells on the same ${args.backgroundMode === 'transparent' ? 'transparent' : `uniform ${getPetChromaKeyHex(args.chromaKeyColor)}`} background.`,
    buildBackgroundRule(args.backgroundMode, args.chromaKeyColor, true)
  ].join(' ')
}

export function buildPetStudioContinuationPrompt(args: {
  pose: PetActionId
  actionLabel?: string
  subject: string
  frameNumber: number
  totalFrames: number
  sequenceIndex: number
  sequenceTotal: number
  actionDescription?: string
  hasPreviousFrame: boolean
  hasNextFrame: boolean
  closesLoop: boolean
  backgroundMode: PetBackgroundMode
  chromaKeyColor?: PetChromaKeyColor
  geometry?: PetStudioFrameGeometry
}): string {
  const subject = args.subject.trim() || 'the pet'
  const actionLabel = args.actionLabel?.trim() || args.pose
  const actionDescription = args.actionDescription?.trim()
  const continuityRule = args.hasNextFrame
    ? `Use the fixed next-boundary reference to place this frame at motion progress ${args.sequenceIndex}/${args.sequenceTotal + 1} between the original insertion boundaries. Advance from the preceding phase toward that boundary without copying either endpoint.${args.closesLoop ? ' The next boundary is also the first frame of the action, so this transition must close the animation loop cleanly.' : ''}`
    : args.hasPreviousFrame
      ? 'Advance one clear neighboring motion phase from the preceding-frame reference while preserving velocity, direction and body mechanics.'
      : 'Establish a clear motion phase that can seed the requested animation sequence.'
  return [
    'Create one new animation frame for the same desktop-pet character.',
    'The supplied references are ordered as canonical identity, immediately preceding frame, and fixed next boundary; exact duplicate images may be supplied only once.',
    'The canonical identity controls face, silhouette, palette, materials and accessories. The preceding frame controls local motion continuity.',
    continuityRule,
    `The action is "${actionLabel}" (action id: ${args.pose}) for ${subject}. This is inserted frame ${args.sequenceIndex} of ${args.sequenceTotal}, occupying frame ${args.frameNumber} of ${args.totalFrames} in the final action.`,
    actionDescription
      ? `Follow this action-level direction consistently across the whole sequence: ${actionDescription}.`
      : 'Use the named action as the action-level direction and keep it consistent across the whole sequence.',
    'Keep camera, scale, facing direction, baseline, line quality and lighting consistent. Show the complete character with no detached motion effects.',
    geometryRule(args.geometry),
    buildBackgroundRule(args.backgroundMode, args.chromaKeyColor)
  ].join(' ')
}

export function buildPetStudioReplacementPrompt(args: {
  pose: PetActionId
  actionLabel?: string
  subject: string
  frameNumber: number
  totalFrames: number
  actionDescription?: string
  backgroundMode: PetBackgroundMode
  chromaKeyColor?: PetChromaKeyColor
  geometry: PetStudioFrameGeometry
  appearanceInstruction?: string
}): string {
  const subject = args.subject.trim() || 'the pet'
  const actionLabel = args.actionLabel?.trim() || args.pose
  const actionDescription = args.actionDescription?.trim()
  return [
    'Redraw exactly one desktop-pet animation frame.',
    'Reference image 1 is the canonical identity and controls face, silhouette, palette, materials and accessories.',
    'Reference image 2 is the original target frame and controls the required pose and composition.',
    'Reference image 3, when present, is the adjacent continuity frame and controls motion cadence only.',
    `Keep the "${actionLabel}" (action id: ${args.pose}) action and the motion phase of frame ${args.frameNumber} of ${args.totalFrames} for ${subject}.`,
    actionDescription
      ? `Keep this action-level direction consistent: ${actionDescription}.`
      : 'Keep the named action consistent with the rest of its animation sequence.',
    instructionRule(args.appearanceInstruction ?? ''),
    'Do not change camera, facing direction, baseline or body proportions. Show the complete character with no detached motion effects.',
    geometryRule(args.geometry),
    buildBackgroundRule(args.backgroundMode, args.chromaKeyColor)
  ].join(' ')
}

export function buildPetStudioIdentityRestylePrompt(args: {
  subject: string
  appearanceInstruction: string
  backgroundMode: PetBackgroundMode
  chromaKeyColor?: PetChromaKeyColor
  geometry: PetStudioFrameGeometry
}): string {
  return [
    'Redesign the desktop-pet character shown in reference image 1 while preserving its recognizable identity, species, face structure and body proportions.',
    instructionRule(args.appearanceInstruction),
    `The character description is ${args.subject.trim() || 'the imported pet'}. Keep the original idle pose, facing direction, camera and baseline.`,
    'This result becomes the canonical identity reference for every other animation frame, so use a clean stable silhouette and consistent accessories.',
    geometryRule(args.geometry),
    buildBackgroundRule(args.backgroundMode, args.chromaKeyColor)
  ].join(' ')
}
