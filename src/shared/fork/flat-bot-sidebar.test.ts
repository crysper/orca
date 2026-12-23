import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../bots/bot-chat-tree'
import { HOME_CHAT_TITLE } from '../bots/bot-chat-tree-homes'
import type { BotSidebarChatView } from '../bots/bot-sidebar-tree'
import {
  buildFlatBotSidebarTree,
  isFlatBotChatNonEmpty,
  resolveFlatBotChatTitle,
  selectFlatBotSidebarChats,
  shouldSuppressFlatBotSidebarList
} from './flat-bot-sidebar'

function makeWorker(
  worktreeId: string,
  state: BotChatTreeWorker['state'] = 'running'
): BotChatTreeWorker {
  return {
    key: `worker:${worktreeId}`,
    title: worktreeId,
    state,
    startedAt: 100,
    worktreeId
  }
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

function makeView(
  chat: BotChatTreeChat,
  opts: Partial<Pick<BotSidebarChatView<{ id: string }>, 'foldable' | 'open' | 'lines'>> = {}
): BotSidebarChatView<{ id: string }> {
  return {
    chat,
    foldable: opts.foldable ?? false,
    open: opts.open ?? false,
    trailing: null,
    lines: opts.lines ?? [],
    paging: null,
    steps: 0
  }
}

describe('resolveFlatBotChatTitle', () => {
  it('never returns "Home Chat" when a preview exists', () => {
    const home = makeChat({
      chatId: 'home-1',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      preview: '  Fix the sidebar   spacing and layout  '
    })
    expect(resolveFlatBotChatTitle(home)).toBe('Fix the sidebar spacing and layout')
  })

  it('falls back to "New chat" when title is "Home Chat" and there is no preview', () => {
    const home = makeChat({
      chatId: 'home-1',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      preview: undefined
    })
    expect(resolveFlatBotChatTitle(home)).toBe('New chat')
  })

  it('keeps real conversation titles intact', () => {
    const side = makeChat({
      chatId: 'side-1',
      title: 'Refactor auth middleware',
      preview: 'All tests pass'
    })
    expect(resolveFlatBotChatTitle(side)).toBe('Refactor auth middleware')
  })

  it('prefers preview over generic "New chat" title and truncates long previews cleanly', () => {
    const longPreview = 'A'.repeat(80)
    const chat = makeChat({
      chatId: 'side-2',
      title: 'New chat',
      preview: longPreview
    })
    const title = resolveFlatBotChatTitle(chat)
    expect(title.length).toBe(60)
    expect(title.endsWith('…')).toBe(true)
  })

  it('falls back to originLabel before generic fallback when title is empty', () => {
    const connector = makeChat({
      chatId: 'slack-1',
      origin: 'slack',
      title: '',
      originLabel: '#deployments'
    })
    expect(resolveFlatBotChatTitle(connector)).toBe('#deployments')
  })
})

describe('shouldSuppressFlatBotSidebarList', () => {
  it('suppresses the sub-row when there are 0 or 1 visible active chats with no workers or stray lines', () => {
    expect(shouldSuppressFlatBotSidebarList([], [])).toBe(true)
    const only = makeView(makeChat({ chatId: 'home-1', origin: 'home', title: HOME_CHAT_TITLE }))
    expect(shouldSuppressFlatBotSidebarList([only], [])).toBe(true)
  })

  it('does not suppress when there are 2 or more conversations', () => {
    const views = [
      makeView(makeChat({ chatId: 'home-1', origin: 'home' })),
      makeView(makeChat({ chatId: 'side-1', origin: 'side' }))
    ]
    expect(shouldSuppressFlatBotSidebarList(views, [])).toBe(false)
  })

  it('does not suppress when the single conversation has workers or stray workspaces', () => {
    const withWorkers = makeView(makeChat({ chatId: 'home-1', origin: 'home' }), {
      foldable: true,
      open: false,
      lines: [{ id: 'wt-1' }]
    })
    expect(shouldSuppressFlatBotSidebarList([withWorkers], [])).toBe(false)

    const plain = makeView(makeChat({ chatId: 'home-1', origin: 'home' }))
    expect(shouldSuppressFlatBotSidebarList([plain], [{ id: 'wt-stray' }])).toBe(false)
  })
})

describe('selectFlatBotSidebarChats', () => {
  it('orders multi-chat lists flatly by priority and recency without pinning Home Chat', () => {
    const chats = [
      makeChat({ chatId: 'home', origin: 'home', title: HOME_CHAT_TITLE, lastActiveAt: 100 }),
      makeChat({ chatId: 'newer-side', origin: 'side', title: 'Newer', lastActiveAt: 500 }),
      makeChat({ chatId: 'replying', origin: 'side', live: 'replying', lastActiveAt: 50 }),
      makeChat({ chatId: 'needs-you', origin: 'side', live: 'needs-you', lastActiveAt: 10 })
    ]
    expect(selectFlatBotSidebarChats(chats).map((c) => c.chatId)).toEqual([
      'needs-you',
      'replying',
      'newer-side',
      'home'
    ])
  })

  it('excludes closed, archived, and untitled empty chats so a single active chat hides its sub-row', () => {
    const activeChat = makeChat({
      chatId: 'research-1',
      title: 'Research topic',
      lastActiveAt: 2_000,
      closed: false,
      tab: true
    })
    const emptyUntitled = makeChat({
      chatId: 'empty-untitled',
      title: 'New chat',
      lastActiveAt: 0,
      preview: '',
      closed: false,
      tab: true
    })
    const closedOld = makeChat({
      chatId: 'closed-old',
      title: 'Old closed chat',
      lastActiveAt: 1_500,
      preview: 'Done',
      closed: true,
      tab: false
    })
    const archivedChat = makeChat({
      chatId: 'archived-1',
      title: 'Archived chat',
      lastActiveAt: 1_800,
      preview: 'Still in history',
      closed: false,
      tab: true
    })
    const unmadeHome = makeChat({
      chatId: '',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      lastActiveAt: 0,
      tab: undefined
    })

    expect(isFlatBotChatNonEmpty(emptyUntitled)).toBe(false)

    const selected = selectFlatBotSidebarChats(
      [unmadeHome, activeChat, emptyUntitled, closedOld, archivedChat],
      { archivedChatIds: new Set(['archived-1']) }
    )
    expect(selected.map((c) => c.chatId)).toEqual(['research-1'])
    expect(shouldSuppressFlatBotSidebarList([makeView(selected[0]!)], [])).toBe(true)
  })

  it('keeps an empty chat only when it is currently tabbed and active', () => {
    const activeChat = makeChat({
      chatId: 'real-1',
      title: 'Investigate bug',
      lastActiveAt: 2_000,
      closed: false,
      tab: true
    })
    const freshFocusedTab = makeChat({
      chatId: 'fresh-tab',
      title: 'New chat',
      lastActiveAt: 0,
      tab: true,
      closed: false
    })

    expect(
      selectFlatBotSidebarChats([activeChat, freshFocusedTab], { activeChatId: 'fresh-tab' }).map(
        (c) => c.chatId
      )
    ).toEqual(['fresh-tab', 'real-1'])

    expect(
      selectFlatBotSidebarChats([activeChat, freshFocusedTab], { activeChatId: 'real-1' }).map(
        (c) => c.chatId
      )
    ).toEqual(['real-1'])
  })

  it('collapses 2 active chats down to 0 sub-rows when one is archived', () => {
    const chatA = makeChat({ chatId: 'chat-a', title: 'First', lastActiveAt: 2_000 })
    const chatB = makeChat({ chatId: 'chat-b', title: 'Second', lastActiveAt: 1_000 })

    const before = buildFlatBotSidebarTree({
      chats: [chatA, chatB],
      workspaces: [],
      workspaceChats: {},
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: null
    })
    expect(before.chats.map((v) => v.chat.chatId)).toEqual(['chat-a', 'chat-b'])
    expect(shouldSuppressFlatBotSidebarList(before.chats, before.stray)).toBe(false)

    const after = buildFlatBotSidebarTree(
      {
        chats: [chatA, chatB],
        workspaces: [],
        workspaceChats: {},
        foldOf: () => 'open',
        stepsOf: () => 0,
        activeLineId: null
      },
      { archivedChatIds: new Set(['chat-b']) }
    )
    expect(after.chats.map((v) => v.chat.chatId)).toEqual(['chat-a'])
    expect(shouldSuppressFlatBotSidebarList(after.chats, after.stray)).toBe(true)
  })
})

describe('buildFlatBotSidebarTree', () => {
  it('groups workspaces under active chats and preserves flat order and metadata', () => {
    const home = makeChat({
      chatId: 'home',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      lastActiveAt: 200,
      tab: true,
      closed: false
    })
    const activeSide = makeChat({
      chatId: 'side-1',
      origin: 'side',
      title: 'Active work',
      lastActiveAt: 500,
      tab: false,
      closed: false,
      running: [makeWorker('wt-side')],
      runningTotal: 1
    })

    const tree = buildFlatBotSidebarTree({
      chats: [home, activeSide],
      workspaces: [{ id: 'wt-side' }],
      workspaceChats: { 'wt-side': 'side-1' },
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: null
    })

    expect(tree.chats.map((v) => v.chat.chatId)).toEqual(['side-1', 'home'])
    expect(tree.chats[0]?.chat.tab).toBe(false)
    expect(tree.chats[0]?.lines.map((l) => l.id)).toEqual(['wt-side'])
    expect(tree.stray).toEqual([])
  })
})
