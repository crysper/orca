import { useEffect, useMemo } from 'react'
import { useShallow } from '@/store/shallow'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import type { Bot } from '../../../../shared/bot-types'
import { botChatFoldKey, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotLineLive } from '../../../../shared/bots/bot-sidebar-chat-groups'
import type { BotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import {
  buildFlatBotSidebarTree,
  selectFlatBotSidebarChats
} from '../../../../shared/fork/flat-bot-sidebar'
import type { Worktree } from '../../../../shared/worktree/types'
import { reconcileArchivedBotChats, useArchivedBotChatIds } from './archived-bot-chats'

/** Builds the flat bot sidebar view with archived-chat filtering and auto-unarchive reconciliation. */
export function useFlatBotSidebarView(input: {
  bot: Bot
  chats: readonly BotChatTreeChat[]
  workspaces: readonly Worktree[]
  workspaceChats: Readonly<Record<string, string>>
  workspaceChatsByHost?: Readonly<Record<string, string>>
  steps: Readonly<Record<string, number>>
  activeLine: Worktree | undefined
  lineLive?: BotLineLive
  frontChatId: string | null
}): BotSidebarTree<Worktree> {
  const {
    bot,
    chats,
    workspaces,
    workspaceChats,
    workspaceChatsByHost,
    steps,
    activeLine,
    lineLive,
    frontChatId
  } = input
  const archivedChatIds = useArchivedBotChatIds(bot.hostId, bot.id)

  useEffect(() => {
    reconcileArchivedBotChats(bot.hostId, bot.id, chats, frontChatId)
  }, [bot.hostId, bot.id, chats, frontChatId])

  const listed = useMemo(
    () => selectFlatBotSidebarChats(chats, { archivedChatIds, activeChatId: frontChatId }),
    [chats, archivedChatIds, frontChatId]
  )
  const foldKeys = useMemo(
    () => listed.map((chat) => botChatFoldKey(bot.hostId, bot.id, chat.chatId)),
    [listed, bot.hostId, bot.id]
  )
  const folds = useAppStoreFields(
    ['botChatFolds'],
    useShallow((s) => foldKeys.map((key) => s.botChatFolds[key]))
  )

  return useMemo(() => {
    const foldById = new Map(listed.map((chat, index) => [chat.chatId, folds[index]]))
    return buildFlatBotSidebarTree(
      {
        chats,
        workspaces,
        workspaceChats,
        workspaceChatsByHost,
        botHostId: bot.hostId,
        foldOf: (chatId) => foldById.get(chatId),
        stepsOf: (chatId) => steps[chatId] ?? 0,
        activeLine,
        lineLive
      },
      { archivedChatIds, activeChatId: frontChatId }
    )
  }, [
    chats,
    listed,
    workspaceChats,
    workspaceChatsByHost,
    bot.hostId,
    workspaces,
    folds,
    steps,
    activeLine,
    lineLive,
    archivedChatIds,
    frontChatId
  ])
}
