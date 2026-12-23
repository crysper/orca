import type { BotChatTreeChat } from '../bots/bot-chat-tree'
import { HOME_CHAT_TITLE } from '../bots/bot-chat-tree-homes'
import type { BotSidebarWorkspaceLike } from '../bots/bot-sidebar-chat-groups'
import {
  buildBotSidebarTree,
  type BotSidebarChatView,
  type BotSidebarTree
} from '../bots/bot-sidebar-tree'

export const FLAT_BOT_SIDEBAR_PREVIOUS_CHAT_CAP = 12
export const FLAT_BOT_CHAT_TITLE_MAX_LEN = 60

const DEFAULT_NEW_CHAT_TITLE = 'New chat'

/** Whether a chat has any real conversation content or worker activity. */
export function isFlatBotChatNonEmpty(chat: BotChatTreeChat): boolean {
  return (
    chat.lastActiveAt > 0 ||
    Boolean(chat.preview?.trim()) ||
    chat.runningTotal > 0 ||
    chat.finishedTotal > 0 ||
    chat.live !== 'idle' ||
    chat.unread ||
    Boolean(chat.turnDone)
  )
}

function flatChatWaitsOnOwner(chat: BotChatTreeChat): boolean {
  return chat.live === 'needs-you' || chat.running.some((worker) => worker.state === 'needs-you')
}

function flatChatOrderRank(chat: BotChatTreeChat): number {
  if (flatChatWaitsOnOwner(chat)) {
    return 0
  }
  if (chat.live === 'replying' || chat.runningTotal > 0) {
    return 1
  }
  if (!chat.closed && chat.tab === true && chat.lastActiveAt === 0) {
    return 2
  }
  return 3
}

function compareFlatBotChats(a: BotChatTreeChat, b: BotChatTreeChat): number {
  return (
    flatChatOrderRank(a) - flatChatOrderRank(b) ||
    b.lastActiveAt - a.lastActiveAt ||
    (a.chatId < b.chatId ? -1 : a.chatId > b.chatId ? 1 : 0)
  )
}

/** Selects and orders a bot's sidebar chats flatly: open chats plus recent non-empty previous/closed
 *  chats (capped), with empty unstarted chats filtered out and no Home Chat pinning. */
export function selectFlatBotSidebarChats(
  chats: readonly BotChatTreeChat[],
  previousChatCap: number = FLAT_BOT_SIDEBAR_PREVIOUS_CHAT_CAP
): BotChatTreeChat[] {
  const open: BotChatTreeChat[] = []
  const previous: BotChatTreeChat[] = []
  const seen = new Set<string>()

  for (const chat of chats) {
    if (seen.has(chat.chatId)) {
      continue
    }
    seen.add(chat.chatId)

    const isOpenTab = !chat.closed && chat.tab !== false
    if (isOpenTab) {
      // Keep open tabbed chats, or an active/non-empty chat; drop unmade empty placeholders if other chats exist.
      if (chat.chatId !== '' || chat.tab === true || isFlatBotChatNonEmpty(chat)) {
        open.push(chat)
      }
    } else if (chat.chatId !== '' && !chat.homeOf && isFlatBotChatNonEmpty(chat)) {
      previous.push(chat)
    }
  }

  previous.sort(
    (a, b) =>
      b.lastActiveAt - a.lastActiveAt || (a.chatId < b.chatId ? -1 : a.chatId > b.chatId ? 1 : 0)
  )
  const retainedPrevious = previous.slice(0, Math.max(0, previousChatCap))
  const combined = [...open, ...retainedPrevious]

  // Preserve an unmade Home placeholder only when the bot has no other chats at all.
  if (combined.length === 0) {
    const placeholder = chats.find((chat) => !chat.closed && chat.origin === 'home')
    return placeholder ? [placeholder] : []
  }

  return combined.sort(compareFlatBotChats)
}

/** Derives a clean sidebar title without ever showing the hardcoded "Home Chat" label. */
export function resolveFlatBotChatTitle(
  chat: Pick<BotChatTreeChat, 'title' | 'preview' | 'origin' | 'originLabel'>,
  fallback: string = DEFAULT_NEW_CHAT_TITLE
): string {
  const rawTitle = chat.title.trim()
  const isHomeLabel = rawTitle.toLowerCase() === HOME_CHAT_TITLE.toLowerCase()
  const isGenericNew = rawTitle.toLowerCase() === DEFAULT_NEW_CHAT_TITLE.toLowerCase()
  const preview = (chat.preview ?? '').replace(/\s+/g, ' ').trim()

  if (rawTitle && !isHomeLabel && (!isGenericNew || !preview)) {
    return rawTitle
  }
  if (preview) {
    return preview.length > FLAT_BOT_CHAT_TITLE_MAX_LEN
      ? `${preview.slice(0, FLAT_BOT_CHAT_TITLE_MAX_LEN - 1).trimEnd()}…`
      : preview
  }
  const originLabel = chat.originLabel?.trim()
  if (originLabel) {
    return originLabel
  }
  return fallback
}

/** Suppresses the sub-row list when there is only 1 conversation and no workers or stray workspaces. */
export function shouldSuppressFlatBotSidebarList<T>(
  views: readonly BotSidebarChatView<T>[],
  stray: readonly T[]
): boolean {
  if (views.length !== 1 || stray.length > 0) {
    return false
  }
  const only = views[0]
  return !only.foldable && only.lines.length === 0
}

/** Builds the sidebar tree for flat bot chats, keeping workspaces grouped under retained previous
 *  chats while restoring original chat metadata and flat ordering. */
export function buildFlatBotSidebarTree<T extends BotSidebarWorkspaceLike>(
  input: Parameters<typeof buildBotSidebarTree<T>>[0],
  previousChatCap: number = FLAT_BOT_SIDEBAR_PREVIOUS_CHAT_CAP
): BotSidebarTree<T> {
  const selected = selectFlatBotSidebarChats(input.chats, previousChatCap)
  const selectedById = new Map(selected.map((chat, index) => [chat.chatId, { chat, index }]))

  // Present selected previous chats as open+tabbed so upstream workspace grouping keeps their lines.
  const normalizedChats = input.chats.map((chat) =>
    selectedById.has(chat.chatId) ? { ...chat, closed: false, tab: true } : chat
  )

  const tree = buildBotSidebarTree({
    ...input,
    chats: normalizedChats
  })

  const flatChats = tree.chats
    .filter((view) => selectedById.has(view.chat.chatId))
    .map((view) => ({
      ...view,
      chat: selectedById.get(view.chat.chatId)!.chat
    }))
    .sort((a, b) => selectedById.get(a.chat.chatId)!.index - selectedById.get(b.chat.chatId)!.index)

  return {
    ...tree,
    chats: flatChats
  }
}
