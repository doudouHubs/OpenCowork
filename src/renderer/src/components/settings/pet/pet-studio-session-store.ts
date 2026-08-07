import { create } from 'zustand'
import { PET_POSE_KEYS, type PetActionId, type PetPoseKey } from '../../../../../shared/pet-atlas'
import {
  createBlankPetStudioProject,
  fingerprintPetStudioProject,
  petStudioProjectReducer,
  type PetStudioProject,
  type PetStudioProjectAction
} from './pet-studio-model'

export type PetStudioImageQuality = 'auto' | 'high' | 'medium' | 'low'
export type PetStudioEditorMode = 'actions' | 'behaviors'

export interface PetStudioReferenceImage {
  data: string
  mediaType: string
  preview: string
}

interface PetStudioSessionData {
  project: PetStudioProject
  baselineProject: PetStudioProject
  baselineFingerprint: string
  sourceSelection: string
  selection: string
  quality: PetStudioImageQuality
  editorMode: PetStudioEditorMode
  appearanceInstruction: string
  selectedPoses: Set<PetPoseKey>
  selectedPose: PetActionId
  selectedFrameId: string | null
  selectedBehaviorId: string
  referenceImage: PetStudioReferenceImage | null
  saving: boolean
  saveRevision: number
}

interface PetStudioSessionStore extends PetStudioSessionData {
  setSession: (patch: Partial<PetStudioSessionData>) => void
  dispatchProject: (action: PetStudioProjectAction) => PetStudioProject
  loadProject: (project: PetStudioProject, sourceSelection: string) => void
  beginSave: () => number | null
  finishSave: (revision: number) => void
  commitSavedProject: (
    revision: number,
    project: PetStudioProject,
    sourceSelection: string
  ) => boolean
}

const initialProject = createBlankPetStudioProject()

/**
 * 工坊草稿只属于当前客户端进程。这里刻意不接 persist，既能跨 Settings 页面卸载保留，
 * 又不会把体积较大的参考图和临时生成文件写进长期配置。
 */
export const usePetStudioSessionStore = create<PetStudioSessionStore>()((set, get) => ({
  project: initialProject,
  baselineProject: initialProject,
  baselineFingerprint: fingerprintPetStudioProject(initialProject),
  sourceSelection: 'new',
  selection: '',
  quality: 'auto',
  editorMode: 'actions',
  appearanceInstruction: '',
  selectedPoses: new Set(PET_POSE_KEYS),
  selectedPose: 'idle',
  selectedFrameId: null,
  selectedBehaviorId: 'feed',
  referenceImage: null,
  saving: false,
  saveRevision: 0,

  setSession: (patch) => set(patch),

  dispatchProject: (action) => {
    const currentProject = get().project
    const nextProject = petStudioProjectReducer(currentProject, action)
    if (nextProject !== currentProject) set({ project: nextProject })
    return nextProject
  },

  loadProject: (project, sourceSelection) =>
    set((state) => ({
      project,
      baselineProject: project,
      baselineFingerprint: fingerprintPetStudioProject(project),
      sourceSelection,
      editorMode: 'actions',
      appearanceInstruction: '',
      selectedPose: 'idle',
      selectedFrameId: project.animations.idle?.frames[0]?.id ?? null,
      selectedBehaviorId: Object.keys(project.behaviors)[0] ?? 'feed',
      referenceImage: null,
      saving: false,
      // 非保存加载会废止任何迟到的保存回调，禁止它反盖用户随后打开的工程。
      saveRevision: state.saveRevision + 1
    })),

  beginSave: () => {
    const state = get()
    if (state.saving) return null
    const revision = state.saveRevision + 1
    set({ saving: true, saveRevision: revision })
    return revision
  },

  finishSave: (revision) => {
    if (get().saveRevision === revision) set({ saving: false })
  },

  commitSavedProject: (revision, project, sourceSelection) => {
    if (get().saveRevision !== revision) return false
    set({
      project,
      baselineProject: project,
      baselineFingerprint: fingerprintPetStudioProject(project),
      sourceSelection,
      editorMode: 'actions',
      appearanceInstruction: '',
      selectedPose: 'idle',
      selectedFrameId: project.animations.idle?.frames[0]?.id ?? null,
      selectedBehaviorId: Object.keys(project.behaviors)[0] ?? 'feed',
      referenceImage: null,
      saving: false
    })
    return true
  }
}))
