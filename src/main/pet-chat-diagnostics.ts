import { writeCrashLogDeferred } from './crash-logger'
import {
  sanitizePetChatDiagnosticEvent,
  type PetChatDiagnosticEvent
} from '../shared/pet-chat-diagnostics'

/**
 * 宠物聊天诊断统一从这里输出，确保终端与持久化日志使用同一份脱敏事件。
 * 返回 false 表示事件不符合共享契约，调用方不得自行绕过校验写盘。
 */
export function recordPetChatDiagnostic(value: unknown): value is PetChatDiagnosticEvent {
  const event = sanitizePetChatDiagnosticEvent(value)
  if (!event) return false

  console.info('[PetChat]', event)
  writeCrashLogDeferred('pet_chat_diagnostic', event)
  return true
}
