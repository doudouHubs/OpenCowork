export const PET_SPRITE_TARGET_HEIGHT = 320

export interface PetSpriteBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface PetSpriteNormalizationArgs {
  paths: string[]
  includeData?: boolean
  targets?: Array<PetSpriteNormalizationTarget | null>
}

export interface PetSpriteNormalizationTarget {
  width: number
  height: number
  subjectBounds: PetSpriteBounds
}

export interface PetSpriteNormalizationFileResult {
  path: string
  originalWidth: number
  originalHeight: number
  subjectBounds: PetSpriteBounds
  outputWidth: number
  outputHeight: number
  changed: boolean
  data?: string
}

export interface PetSpriteNormalizationResponse {
  files?: PetSpriteNormalizationFileResult[]
  error?: string
}
