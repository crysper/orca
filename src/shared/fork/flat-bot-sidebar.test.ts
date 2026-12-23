import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../bots/bot-chat-tree'
import { HOME_CHAT_TITLE } from '../bots/bot-chat-tree-homes'
import type { BotSidebarChatView } from '../bots/bot-sidebar-tree'
import {
  buildFlatBotSidebarTree,
  FLAT_BOT_SIDEBAR_PREVIOUS_CHAT_CAP,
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
  it('suppresses the sub-row when there is only 1 conversation with no workers or stray lines', () => {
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

  it('retains non-empty closed and untabbed previous chats up to the cap', () => {
    const open = makeChat({ chatId: 'current', lastActiveAt: 10_000, tab: true, closed: false })
    const previous = Array.from({ length: FLAT_BOT_SIDEBAR_PREVIOUS_CHAT_CAP + 4 }, (_, i) =>
      makeChat({
        chatId: `prev-${i}`,
        lastActiveAt: 1_000 + i * 100,
        tab: false,
        closed: i % 2 === 0,
        preview: `Previous message ${i}`
      })
    )
    const selected = selectFlatBotSidebarChats([open, ...previous])
    expect(selected).toHaveLength(1 + FLAT_BOT_SIDEBAR_PREVIOUS_CHAT_CAP)
    expect(selected[0]?.chatId).toBe('current')
    // Newest 12 previous chats are kept (prev-15 down to prev-4); oldest 4 (prev-0..3) are dropped.
    expect(selected.map((c) => c.chatId)).toContain('prev-15')
    expect(selected.map((c) => c.chatId)).toContain('prev-4')
    expect(selected.map((c) => c.chatId)).not.toContain('prev-3')
    expect(selected.map((c) => c.chatId)).not.toContain('prev-0')
  })

  it('filters out empty unstarted closed/untabbed chats and empty unmade Home placeholders', () => {
    const emptyClosed = makeChat({
      chatId: 'empty-closed',
      lastActiveAt: 0,
      preview: undefined,
      closed: true,
      tab: false
    })
    const emptyUntabbed = makeChat({
      chatId: 'empty-untabbed',
      lastActiveAt: 0,
      preview: '',
      closed: false,
      tab: false
    })
    const unmadeHome = makeChat({
      chatId: '',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      lastActiveAt: 0,
      tab: undefined
    })
    const freshOpenTab = makeChat({
      chatId: 'fresh-tab',
      title: 'New chat',
      lastActiveAt: 0,
      tab: true,
      closed: false
    })
    const realChat = makeChat({
      chatId: 'real-1',
      title: 'Investigate bug',
      lastActiveAt: 2_000,
      tab: false,
      closed: false
    })

    expect(isFlatBotChatNonEmpty(emptyClosed)).toBe(false)
    expect(isFlatBotChatNonEmpty(emptyUntabbed)).toBe(false)

    const selected = selectFlatBotSidebarChats([
      unmadeHome,
      emptyClosed,
      emptyUntabbed,
      realChat,
      freshOpenTab
    ])
    expect(selected.map((c) => c.chatId)).toEqual(['fresh-tab', 'real-1'])
  })

  it('keeps an unmade Home placeholder when it is the bot’s sole chat', () => {
    const unmadeHome = makeChat({
      chatId: '',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      lastActiveAt: 0,
      tab: undefined
    })
    expect(selectFlatBotSidebarChats([unmadeHome]).map((c) => c.chatId)).toEqual([''])
  })
})

describe('buildFlatBotSidebarTree', () => {
  it('groups workspaces under retained closed/untabbed chats and preserves flat order and metadata', () => {
    const home = makeChat({
      chatId: 'home',
      origin: 'home',
      title: HOME_CHAT_TITLE,
      lastActiveAt: 200,
      tab: true,
      closed: false
    })
    const replaced = makeChat({
      chatId: 'replaced-1',
      origin: 'side',
      title: 'Previous work',
      lastActiveAt: 500,
      tab: false,
      closed: true,
      running: [makeWorker('wt-prev')],
      runningTotal: 1
    })

    const tree = buildFlatBotSidebarTree({
      chats: [home, replaced],
      workspaces: [{ id: 'wt-prev' }],
      workspaceChats: { 'wt-prev': 'replaced-1' },
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: null
    })

    expect(tree.chats.map((v) => v.chat.chatId)).toEqual(['replaced-1', 'home'])
    expect(tree.chats[0]?.chat.closed).toBe(true)
    expect(tree.chats[0]?.chat.tab).toBe(false)
    expect(tree.chats[0]?.lines.map((l) => l.id)).toEqual(['wt-prev'])
    expect(tree.stray).toEqual([])
  })
})
