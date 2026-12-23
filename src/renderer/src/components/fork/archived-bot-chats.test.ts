// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  buildFlatBotSidebarTree,
  shouldSuppressFlatBotSidebarList
} from '../../../../shared/fork/flat-bot-sidebar'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

const storeMocks = vi.hoisted(() => ({
  closeUnifiedTab: vi.fn(),
  unifiedTabsByWorktree: {} as Record<
    string,
    { id: string; contentType: string; entityId: string; executionHostId?: string }[]
  >
}))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      unifiedTabsByWorktree: storeMocks.unifiedTabsByWorktree,
      closeUnifiedTab: storeMocks.closeUnifiedTab
    })
  }
}))

import {
  archiveBotChat,
  getArchivedBotChatIds,
  reconcileArchivedBotChats,
  resetArchivedBotChatsForTests,
  unarchiveBotChat
} from './archived-bot-chats'

const testBot = {
  hostId: 'local',
  id: 'bot-research',
  folderWorkspaceId: 'ws-research'
}

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: false,
    closed: false,
    tab: true,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

describe('archived-bot-chats', () => {
  afterEach(() => {
    resetArchivedBotChatsForTests()
    storeMocks.closeUnifiedTab.mockReset()
    storeMocks.unifiedTabsByWorktree = {}
  })

  it('archives a chat, closes its open tab, and collapses a 2-chat sidebar back to 0 sub-rows', () => {
    const homeKey = folderWorkspaceKey(testBot.folderWorkspaceId)
    storeMocks.unifiedTabsByWorktree = {
      [homeKey]: [
        { id: 'tab-1', contentType: 'agent-session', entityId: 'chat-a', executionHostId: 'local' },
        { id: 'tab-2', contentType: 'agent-session', entityId: 'chat-b', executionHostId: 'local' }
      ]
    }
    const chatA = makeChat({ chatId: 'chat-a', title: 'Alpha', lastActiveAt: 2_000 })
    const chatB = makeChat({ chatId: 'chat-b', title: 'Beta', lastActiveAt: 1_500 })

    archiveBotChat(testBot, chatB)

    expect(storeMocks.closeUnifiedTab).toHaveBeenCalledTimes(1)
    expect(storeMocks.closeUnifiedTab).toHaveBeenCalledWith('tab-2')
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(true)

    const tree = buildFlatBotSidebarTree(
      {
        chats: [chatA, chatB],
        workspaces: [],
        workspaceChats: {},
        foldOf: () => 'open',
        stepsOf: () => 0,
        activeLineId: null
      },
      { archivedChatIds: getArchivedBotChatIds(testBot.hostId, testBot.id) }
    )
    expect(tree.chats.map((v) => v.chat.chatId)).toEqual(['chat-a'])
    expect(shouldSuppressFlatBotSidebarList(tree.chats, tree.stray)).toBe(true)
  })

  it('auto-unarchives when the user reopens the chat or when new unread/activity arrives', () => {
    const chatB = makeChat({ chatId: 'chat-b', title: 'Beta', lastActiveAt: 1_500 })
    archiveBotChat(testBot, chatB)
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(true)

    // Unchanged idle chat stays archived.
    reconcileArchivedBotChats(testBot.hostId, testBot.id, [chatB], 'chat-a')
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(true)

    // Reopening from Chats tab (becomes activeChatId) auto-unarchives it.
    reconcileArchivedBotChats(testBot.hostId, testBot.id, [chatB], 'chat-b')
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(false)

    // Re-archive, then simulate new unread activity -> auto-unarchives.
    archiveBotChat(testBot, chatB)
    reconcileArchivedBotChats(testBot.hostId, testBot.id, [{ ...chatB, unread: true }], null)
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(false)

    // Re-archive, then simulate newer lastActiveAt -> auto-unarchives.
    archiveBotChat(testBot, chatB)
    reconcileArchivedBotChats(testBot.hostId, testBot.id, [{ ...chatB, lastActiveAt: 2_500 }], null)
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(false)

    // Explicit unarchiveBotChat removes entry cleanly.
    archiveBotChat(testBot, chatB)
    unarchiveBotChat(testBot.hostId, testBot.id, 'chat-b')
    expect(getArchivedBotChatIds(testBot.hostId, testBot.id).has('chat-b')).toBe(false)
  })
})
