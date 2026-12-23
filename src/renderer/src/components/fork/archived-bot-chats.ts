import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

const STORAGE_KEY = 'orca.fork.archivedBotChats.v1'

type ArchivedEntry = {
  archivedAt: number
  lastActiveAt: number
}

type ArchivedRecordMap = Record<string, ArchivedEntry>

const listeners = new Set<() => void>()
let cachedRecords: ArchivedRecordMap | null = null
let cachedVersion = 0

function entryKey(hostId: string, botId: string, chatId: string): string {
  return `${hostId}\u0000${botId}\u0000${chatId}`
}

function readStorage(): ArchivedRecordMap {
  if (cachedRecords !== null) {
    return cachedRecords
  }
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean: ArchivedRecordMap = {}
        for (const [key, value] of Object.entries(parsed)) {
          if (
            value &&
            typeof value === 'object' &&
            typeof (value as ArchivedEntry).archivedAt === 'number' &&
            typeof (value as ArchivedEntry).lastActiveAt === 'number'
          ) {
            clean[key] = {
              archivedAt: (value as ArchivedEntry).archivedAt,
              lastActiveAt: (value as ArchivedEntry).lastActiveAt
            }
          }
        }
        cachedRecords = clean
        return cachedRecords
      }
    }
  } catch {
    // Ignore storage read errors in restricted environments.
  }
  cachedRecords = {}
  return cachedRecords
}

function writeStorage(next: ArchivedRecordMap): void {
  cachedRecords = next
  cachedVersion += 1
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota/availability errors.
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getVersion(): number {
  return cachedVersion
}

/** Archives a bot chat non-destructively: hides it from the active sidebar and closes its open tab. */
export function archiveBotChat(
  bot: Pick<Bot, 'hostId' | 'id' | 'folderWorkspaceId'>,
  chat: Pick<BotChatTreeChat, 'chatId' | 'lastActiveAt'>
): void {
  if (!chat.chatId) {
    return
  }
  const key = entryKey(bot.hostId, bot.id, chat.chatId)
  const current = readStorage()
  writeStorage({
    ...current,
    [key]: {
      archivedAt: Date.now(),
      lastActiveAt: chat.lastActiveAt
    }
  })

  // Close the chat's open tab in the bot's workspace if present.
  try {
    const state = useAppStore.getState()
    const homeKey = folderWorkspaceKey(bot.folderWorkspaceId)
    const tabs = state.unifiedTabsByWorktree?.[homeKey] ?? []
    for (const tab of tabs) {
      if (
        tab.contentType === 'agent-session' &&
        tab.entityId === chat.chatId &&
        (!tab.executionHostId || tab.executionHostId === bot.hostId)
      ) {
        state.closeUnifiedTab(tab.id)
      }
    }
  } catch {
    // Ignore store errors when running in isolated unit tests.
  }
}

/** Removes a chat from the archived set so it shows in the active sidebar again. */
export function unarchiveBotChat(hostId: string, botId: string, chatId: string): void {
  if (!chatId) {
    return
  }
  const key = entryKey(hostId, botId, chatId)
  const current = readStorage()
  if (!(key in current)) {
    return
  }
  const next = { ...current }
  delete next[key]
  writeStorage(next)
}

/** Auto-unarchives chats that the user reopened as the active tab or that received new activity. */
export function reconcileArchivedBotChats(
  hostId: string,
  botId: string,
  chats: readonly BotChatTreeChat[],
  activeChatId?: string | null
): void {
  const current = readStorage()
  let next: ArchivedRecordMap | null = null

  for (const chat of chats) {
    if (!chat.chatId) {
      continue
    }
    const key = entryKey(hostId, botId, chat.chatId)
    const entry = current[key]
    if (!entry) {
      continue
    }
    const reopened =
      activeChatId !== null && activeChatId !== undefined && chat.chatId === activeChatId
    const hasNewActivity =
      chat.unread ||
      chat.live !== 'idle' ||
      chat.runningTotal > 0 ||
      chat.lastActiveAt > entry.lastActiveAt
    if (reopened || hasNewActivity) {
      next ??= { ...current }
      delete next[key]
    }
  }

  if (next !== null) {
    writeStorage(next)
  }
}

/** Returns the set of currently archived chatIds for a bot. */
export function getArchivedBotChatIds(hostId: string, botId: string): ReadonlySet<string> {
  const prefix = `${hostId}\u0000${botId}\u0000`
  const current = readStorage()
  const ids = new Set<string>()
  for (const key of Object.keys(current)) {
    if (key.startsWith(prefix)) {
      ids.add(key.slice(prefix.length))
    }
  }
  return ids
}

/** Reactive hook returning archived chatIds for a bot. */
export function useArchivedBotChatIds(hostId: string, botId: string): ReadonlySet<string> {
  const version = useSyncExternalStore(subscribe, getVersion, getVersion)
  return useMemo(() => {
    void version
    return getArchivedBotChatIds(hostId, botId)
  }, [hostId, botId, version])
}

/** Test-only helper to clear in-memory and localStorage archived state. */
export function resetArchivedBotChatsForTests(): void {
  cachedRecords = {}
  cachedVersion += 1
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage errors.
  }
  for (const listener of listeners) {
    listener()
  }
}
