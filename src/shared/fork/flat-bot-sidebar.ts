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

export type SelectFlatBotSidebarOptions = {
  /** Chat IDs locally archived by the user (hidden from active sidebar; preserved in history). */
  archivedChatIds?: ReadonlySet<string>
  /** Currently focused chat tab ID in the bot's workspace (keeps an active new tab visible). */
  activeChatId?: string | null
}

export type SingleFlatBotChatDirectWorkspaces<T> = {
  chatId: string
  workspaces: T[]
  paging: BotSidebarChatView<T>['paging']
  steps: number
}

function isGenericUntitledTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase()
  return (
    normalized === '' ||
    normalized === DEFAULT_NEW_CHAT_TITLE.toLowerCase() ||
    normalized === HOME_CHAT_TITLE.toLowerCase() ||
    normalized === '(untitled)' ||
    normalized === 'untitled'
  )
}

/** Whether a chat has real conversation content or worker activity.
 *  Ghost untitled chats with lastActiveAt > 0 but no title, preview, or activity are treated as empty. */
export function isFlatBotChatNonEmpty(chat: BotChatTreeChat): boolean {
  if (
    Boolean(chat.preview?.trim()) ||
    chat.runningTotal > 0 ||
    chat.finishedTotal > 0 ||
    chat.live !== 'idle' ||
    chat.unread ||
    Boolean(chat.turnDone)
  ) {
    return true
  }
  return chat.lastActiveAt > 0 && !isGenericUntitledTitle(chat.title)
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

/** Selects and orders a bot's active sidebar chats flatly:
 *  - excludes closed chats, archived chats, and empty unmade placeholders
 *  - excludes untitled/empty chats with no preview/activity unless currently tabbed & active
 *  - no Home Chat pinning */
export function selectFlatBotSidebarChats(
  chats: readonly BotChatTreeChat[],
  options: SelectFlatBotSidebarOptions = {}
): BotChatTreeChat[] {
  const { archivedChatIds, activeChatId = null } = options
  const active: BotChatTreeChat[] = []
  const seen = new Set<string>()

  for (const chat of chats) {
    if (!chat.chatId || seen.has(chat.chatId)) {
      continue
    }
    seen.add(chat.chatId)

    if (chat.closed || archivedChatIds?.has(chat.chatId)) {
      continue
    }

    const nonEmpty = isFlatBotChatNonEmpty(chat)
    const isActiveFocusedTab =
      chat.tab === true && activeChatId !== null && chat.chatId === activeChatId
    if (!nonEmpty && !isActiveFocusedTab) {
      continue
    }

    active.push(chat)
  }

  return active.sort(compareFlatBotChats)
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

/** Suppresses the sub-row list when there are <= 1 visible active chats and no workers or stray workspaces. */
export function shouldSuppressFlatBotSidebarList<T>(
  views: readonly BotSidebarChatView<T>[],
  stray: readonly T[]
): boolean {
  if (stray.length > 0) {
    return false
  }
  if (views.length === 0) {
    return true
  }
  if (views.length === 1) {
    const only = views[0]
    return !only.foldable && only.lines.length === 0
  }
  return false
}

/** When a bot has only 1 visible active chat (and no older chats), suppresses the redundant chat
 *  sub-row and lifts its worker workspaces (plus any stray workspaces) directly under the bot row. */
export function resolveSingleFlatBotChatDirectWorkspaces<T extends BotSidebarWorkspaceLike>(
  views: readonly BotSidebarChatView<T>[],
  stray: readonly T[],
  olderCount: number = 0
): SingleFlatBotChatDirectWorkspaces<T> | null {
  if (olderCount > 0 || views.length !== 1) {
    return null
  }
  const only = views[0]
  const workspaces: T[] = []
  const seen = new Set<string>()
  for (const ws of [...only.lines, ...stray]) {
    if (!seen.has(ws.id)) {
      seen.add(ws.id)
      workspaces.push(ws)
    }
  }
  return {
    chatId: only.chat.chatId,
    workspaces,
    paging: only.paging,
    steps: only.steps
  }
}

/** Builds the sidebar tree for flat bot chats, keeping a sole active chat unfolded so its worker
 *  workspaces can be lifted directly under the bot row without a duplicate chat wrapper. */
export function buildFlatBotSidebarTree<T extends BotSidebarWorkspaceLike>(
  input: Parameters<typeof buildBotSidebarTree<T>>[0],
  options: SelectFlatBotSidebarOptions = {}
): BotSidebarTree<T> {
  const selected = selectFlatBotSidebarChats(input.chats, options)
  const selectedById = new Map(selected.map((chat, index) => [chat.chatId, { chat, index }]))

  // Present selected active chats as open+tabbed so upstream workspace grouping keeps their lines.
  const normalizedChats = input.chats.map((chat) =>
    selectedById.has(chat.chatId) ? { ...chat, closed: false, tab: true } : chat
  )

  const tree = buildBotSidebarTree({
    ...input,
    chats: normalizedChats,
    // A sole active chat is never rendered as a foldable sub-row; keep its workspaces unfolded.
    foldOf: selected.length === 1 ? () => 'open' : input.foldOf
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
