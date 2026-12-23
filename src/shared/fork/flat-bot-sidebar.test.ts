import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../bots/bot-chat-tree'
import { HOME_CHAT_TITLE } from '../bots/bot-chat-tree-homes'
import type { BotSidebarChatView } from '../bots/bot-sidebar-tree'
import {
  buildFlatBotSidebarTree,
  isFlatBotChatNonEmpty,
  resolveFlatBotChatTitle,
  resolveSingleFlatBotChatDirectWorkspaces,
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
})

describe('selectFlatBotSidebarChats', () => {
  it('orders multi-chat lists flatly by priority and recency without pinning Home Chat', () => {
    const chats = [
      makeChat({
        chatId: 'home',
        origin: 'home',
        title: HOME_CHAT_TITLE,
        preview: 'Home message',
        lastActiveAt: 100
      }),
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

  it('filters out ghost untitled chats even when lastActiveAt > 0', () => {
    const ghostUntitled = makeChat({
      chatId: '16b4cf5c',
      title: '',
      preview: undefined,
      lastActiveAt: 1_700_000_000,
      closed: false,
      tab: true
    })
    const ghostNewChat = makeChat({
      chatId: 'ghost-new',
      title: 'New chat',
      preview: '',
      lastActiveAt: 1_700_000_000,
      closed: false,
      tab: true
    })
    const ghostParenUntitled = makeChat({
      chatId: 'ghost-paren',
      title: '(untitled)',
      preview: '   ',
      lastActiveAt: 1_700_000_000,
      closed: false,
      tab: true
    })
    const realChat = makeChat({
      chatId: 'research-1',
      title: HOME_CHAT_TITLE,
      preview: 'Fair criticism. I researched individual...',
      lastActiveAt: 1_700_005_000,
      closed: false,
      tab: true
    })

    expect(isFlatBotChatNonEmpty(ghostUntitled)).toBe(false)
    expect(isFlatBotChatNonEmpty(ghostNewChat)).toBe(false)
    expect(isFlatBotChatNonEmpty(ghostParenUntitled)).toBe(false)
    expect(isFlatBotChatNonEmpty(realChat)).toBe(true)

    const selected = selectFlatBotSidebarChats([
      realChat,
      ghostUntitled,
      ghostNewChat,
      ghostParenUntitled
    ])
    expect(selected.map((c) => c.chatId)).toEqual(['research-1'])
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
})

describe('resolveSingleFlatBotChatDirectWorkspaces & buildFlatBotSidebarTree', () => {
  it('lifts 3 worker workspaces directly under the bot row (unfolded) for a single active chat', () => {
    const researchChat = makeChat({
      chatId: 'research-1',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      preview: 'Fair criticism. I researched individual...',
      lastActiveAt: 2_000,
      running: [makeWorker('wt-1'), makeWorker('wt-2'), makeWorker('wt-3')],
      runningTotal: 3
    })
    const ghostUntitled = makeChat({
      chatId: '16b4cf5c',
      title: '',
      preview: undefined,
      lastActiveAt: 1_000,
      closed: false,
      tab: true
    })

    // Even when foldOf would return 'closed', a sole active chat is kept unfolded so workers lift directly.
    const tree = buildFlatBotSidebarTree({
      chats: [researchChat, ghostUntitled],
      workspaces: [{ id: 'wt-1' }, { id: 'wt-2' }, { id: 'wt-3' }],
      workspaceChats: { 'wt-1': 'research-1', 'wt-2': 'research-1', 'wt-3': 'research-1' },
      foldOf: () => 'closed',
      stepsOf: () => 0,
      activeLineId: null
    })

    expect(tree.chats.map((v) => v.chat.chatId)).toEqual(['research-1'])
    expect(tree.chats[0]?.open).toBe(true)

    const lifted = resolveSingleFlatBotChatDirectWorkspaces(tree.chats, tree.stray, 0)
    expect(lifted).not.toBeNull()
    expect(lifted?.chatId).toBe('research-1')
    expect(lifted?.workspaces.map((w) => w.id)).toEqual(['wt-1', 'wt-2', 'wt-3'])
  })

  it('renders nothing under the bot row when a single active chat has 0 workers', () => {
    const soloChat = makeChat({
      chatId: 'main-1',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      preview: 'Main builder work',
      lastActiveAt: 2_000
    })

    const tree = buildFlatBotSidebarTree({
      chats: [soloChat],
      workspaces: [],
      workspaceChats: {},
      foldOf: () => 'closed',
      stepsOf: () => 0,
      activeLineId: null
    })

    const lifted = resolveSingleFlatBotChatDirectWorkspaces(tree.chats, tree.stray, 0)
    expect(lifted).not.toBeNull()
    expect(lifted?.workspaces).toEqual([])
  })

  it('renders 2+ active chats flat under the bot row and lifts workers when archived down to 1', () => {
    const chatA = makeChat({
      chatId: 'chat-a',
      title: 'First',
      lastActiveAt: 2_000,
      running: [makeWorker('wt-a')],
      runningTotal: 1
    })
    const chatB = makeChat({ chatId: 'chat-b', title: 'Second', lastActiveAt: 1_000 })

    const before = buildFlatBotSidebarTree({
      chats: [chatA, chatB],
      workspaces: [{ id: 'wt-a' }],
      workspaceChats: { 'wt-a': 'chat-a' },
      foldOf: () => 'closed',
      stepsOf: () => 0,
      activeLineId: null
    })
    expect(before.chats.map((v) => v.chat.chatId)).toEqual(['chat-a', 'chat-b'])
    expect(resolveSingleFlatBotChatDirectWorkspaces(before.chats, before.stray, 0)).toBeNull()

    const after = buildFlatBotSidebarTree(
      {
        chats: [chatA, chatB],
        workspaces: [{ id: 'wt-a' }],
        workspaceChats: { 'wt-a': 'chat-a' },
        foldOf: () => 'closed',
        stepsOf: () => 0,
        activeLineId: null
      },
      { archivedChatIds: new Set(['chat-b']) }
    )
    const lifted = resolveSingleFlatBotChatDirectWorkspaces(after.chats, after.stray, 0)
    expect(lifted).not.toBeNull()
    expect(lifted?.workspaces.map((w) => w.id)).toEqual(['wt-a'])
  })
})
