import { PET_ATLAS_MAX_FRAMES_PER_ACTION } from './pet-atlas'

export interface PetActionSheetLayout {
  columns: number
  rows: number
  frameCount: number
}

export interface PetActionSheetSplitArgs {
  filePath: string
  frameCount: number
}

export interface PetActionSheetSplitFrame {
  filePath: string
  data: string
  width: number
  height: number
}

export interface PetActionSheetSplitResponse {
  layout?: PetActionSheetLayout
  frames?: PetActionSheetSplitFrame[]
  error?: string
}

/**
 * 序列图优先保证每格仍接近角色的竖向构图，不能为了顺序强塞成一整行，
 * 否则帧数一多每格过窄，模型会把角色缩得像火柴棍。
 */
export function resolvePetActionSheetLayout(frameCount: number): PetActionSheetLayout {
  if (
    !Number.isInteger(frameCount) ||
    frameCount < 1 ||
    frameCount > PET_ATLAS_MAX_FRAMES_PER_ACTION
  ) {
    throw new Error(
      `Pet action sheet requires 1-${PET_ATLAS_MAX_FRAMES_PER_ACTION} frames.`
    )
  }

  const columns =
    frameCount <= 2 ? frameCount : frameCount <= 4 ? 2 : frameCount <= 6 ? 3 : 4
  return {
    columns,
    rows: Math.ceil(frameCount / columns),
    frameCount
  }
}
