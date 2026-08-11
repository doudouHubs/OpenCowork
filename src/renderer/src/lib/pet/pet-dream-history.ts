import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import type {
  PetDreamHistoryPage,
  PetDreamHistoryPageRequest,
  SavePetDreamHistoryInput
} from '../../../../shared/pet-dream-history'

export function listPetDreamHistoryPage(
  input: PetDreamHistoryPageRequest = {}
): Promise<PetDreamHistoryPage> {
  return ipcClient.invoke('pet:dream-history:list', input) as Promise<PetDreamHistoryPage>
}

export async function savePetDreamHistory(input: SavePetDreamHistoryInput): Promise<void> {
  await ipcClient.invoke('pet:dream-history:save', input)
}
