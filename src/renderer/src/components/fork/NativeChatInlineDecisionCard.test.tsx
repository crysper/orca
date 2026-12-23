// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import type { BotItem, BotItemStatus } from '../../../../shared/bots/bot-items'
import type { BotItemQuestion } from '../../../../shared/bots/bot-item-question-view'
import type * as BotItemLiveRead from '../native-chat/bot-items/bot-item-live-read'
import {
  clearRememberedInlineDecisionAnswers,
  parseRecommendedOptionLabel
} from './decision-card-options'
import { NativeChatInlineDecisionCard } from './NativeChatInlineDecisionCard'

const BOT = { hostId: 'local' as const, id: 'bot-1' }

const mockState = vi.hoisted(
  (): {
    live: BotItem | null
  } => ({
    live: null
  })
)

vi.mock('@/lib/bot-hosts', () => ({
  callBotRpc: vi.fn()
}))

vi.mock('@/components/bots/items/bot-item-open', () => ({
  openBotItem: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn()
  }
}))

vi.mock('../native-chat/bot-items/bot-item-live-read', async (importOriginal) => {
  const actual = await importOriginal<typeof BotItemLiveRead>()
  return {
    ...actual,
    useBotItemLiveRead: () => mockState.live
  }
})

function makeLiveItem(overrides: {
  uid?: string
  title?: string
  status?: BotItemStatus
  waitingAsk?: string
  lastEventId?: string
  question?: BotItemQuestion | null
}): BotItem {
  return {
    uid: overrides.uid ?? 'item-1',
    title: overrides.title ?? 'Release prep',
    status: overrides.status ?? 'needs_you',
    waitingAsk: overrides.waitingAsk,
    lastEventId: overrides.lastEventId ?? 'e4',
    question: overrides.question ?? null
  } as BotItem
}

afterEach(() => {
  cleanup()
  clearRememberedInlineDecisionAnswers()
  mockState.live = null
  vi.clearAllMocks()
})

describe('parseRecommendedOptionLabel', () => {
  it('strips parenthesized and bracketed recommended markers case-insensitively', () => {
    expect(parseRecommendedOptionLabel('Ship to canary first (Recommended)')).toEqual({
      displayLabel: 'Ship to canary first',
      recommended: true
    })
    expect(parseRecommendedOptionLabel('Use SQLite [recommended]')).toEqual({
      displayLabel: 'Use SQLite',
      recommended: true
    })
    expect(parseRecommendedOptionLabel('Recommended: Keep existing API')).toEqual({
      displayLabel: 'Keep existing API',
      recommended: true
    })
    expect(parseRecommendedOptionLabel('Skip tests', false)).toEqual({
      displayLabel: 'Skip tests',
      recommended: false
    })
  })
})

describe('NativeChatInlineDecisionCard', () => {
  it('renders options with Recommended badge extraction and accent highlight', () => {
    mockState.live = makeLiveItem({
      uid: 'item-1',
      title: 'Deploy strategy',
      waitingAsk: 'e4',
      question: {
        eventId: 'e4',
        text: 'How should we roll out?',
        decisions: [
          {
            question: 'How should we roll out?',
            replies: [
              {
                label: 'Canary rollout (Recommended)',
                detail: '10% traffic first',
                recommended: false
              },
              { label: 'Full rollout', detail: '100% immediately', recommended: false },
              { label: 'Hold release', recommended: false }
            ]
          }
        ]
      }
    })

    const { container, getByText } = render(
      <NativeChatInlineDecisionCard
        item={{ uid: 'item-1', questionId: 'e4', question: 'How should we roll out?' }}
        home={BOT}
        itemBot={BOT}
        ownerBotId="bot-1"
      />
    )

    expect(getByText('Needs you')).toBeTruthy()
    expect(getByText('Deploy strategy')).toBeTruthy()
    expect(getByText('Canary rollout')).toBeTruthy()
    expect(getByText('Recommended')).toBeTruthy()
    expect(getByText('10% traffic first')).toBeTruthy()
    expect(getByText('Full rollout')).toBeTruthy()
    expect(getByText('Hold release')).toBeTruthy()

    const options = container.querySelectorAll('[data-decision-option]')
    expect(options).toHaveLength(3)
    expect(options[0]?.getAttribute('data-recommended')).toBe('true')
    expect(options[1]?.getAttribute('data-recommended')).toBe('false')
    expect(
      container.querySelector('[data-bot-needs-you]')?.getAttribute('data-bot-needs-you-state')
    ).toBe('waiting')
  })

  it('submits the clicked option via bots.items.owner.comment and transitions to resolved', async () => {
    vi.mocked(callBotRpc).mockResolvedValueOnce({ ok: true })
    mockState.live = makeLiveItem({
      uid: 'item-2',
      waitingAsk: 'e7',
      lastEventId: 'e7',
      question: {
        eventId: 'e7',
        text: 'Which database?',
        decisions: [
          {
            question: 'Which database?',
            replies: [
              { label: 'Postgres', recommended: true },
              { label: 'SQLite', recommended: false }
            ]
          }
        ]
      }
    })

    const { container, getByText } = render(
      <NativeChatInlineDecisionCard
        item={{ uid: 'item-2', questionId: 'e7', question: 'Which database?' }}
        home={BOT}
        itemBot={BOT}
        ownerBotId="bot-1"
      />
    )

    fireEvent.click(getByText('Postgres'))

    await waitFor(() => {
      expect(callBotRpc).toHaveBeenCalledWith(BOT, 'bots.items.owner.comment', {
        botId: 'bot-1',
        item: 'item-2',
        text: 'Postgres',
        questionId: 'e7'
      })
    })

    await waitFor(() => {
      const resolved = container.querySelector('[data-bot-needs-you]')
      expect(resolved?.getAttribute('data-bot-needs-you-state')).toBe('resolved')
      expect(getByText('Answered')).toBeTruthy()
      expect(getByText('Postgres')).toBeTruthy()
    })
  })

  it('triggers matching option via number keys 1-9 when focus is inside card outside input', async () => {
    vi.mocked(callBotRpc).mockResolvedValueOnce({ ok: true })
    mockState.live = makeLiveItem({
      uid: 'item-keys',
      waitingAsk: 'e8',
      lastEventId: 'e8',
      question: {
        eventId: 'e8',
        text: 'Pick environment',
        decisions: [
          {
            question: 'Pick environment',
            replies: [
              { label: 'Staging', recommended: false },
              { label: 'Production', recommended: false }
            ]
          }
        ]
      }
    })

    const { container } = render(
      <NativeChatInlineDecisionCard
        item={{ uid: 'item-keys', questionId: 'e8', question: 'Pick environment' }}
        home={BOT}
        itemBot={BOT}
        ownerBotId="bot-1"
      />
    )

    const card = container.querySelector('[data-inline-decision-card]')!
    fireEvent.keyDown(card, { key: '2' })

    await waitFor(() => {
      expect(callBotRpc).toHaveBeenCalledWith(BOT, 'bots.items.owner.comment', {
        botId: 'bot-1',
        item: 'item-keys',
        text: 'Production',
        questionId: 'e8'
      })
    })
  })

  it('submits a custom text reply via the inline input and shows error toast on failure', async () => {
    vi.mocked(callBotRpc)
      .mockRejectedValueOnce(new Error('Host offline'))
      .mockResolvedValueOnce({ ok: true })

    mockState.live = makeLiveItem({
      uid: 'item-3',
      waitingAsk: 'e9',
      lastEventId: 'e9',
      question: {
        eventId: 'e9',
        text: 'Any custom notes?',
        decisions: [
          {
            question: 'Any custom notes?',
            replies: [{ label: 'Looks good', recommended: true }]
          }
        ]
      }
    })

    const { container, getByLabelText } = render(
      <NativeChatInlineDecisionCard
        item={{ uid: 'item-3', questionId: 'e9', question: 'Any custom notes?' }}
        home={BOT}
        itemBot={BOT}
        ownerBotId="bot-1"
      />
    )

    const input = getByLabelText('Custom answer') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Wait until Monday' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Host offline')
    })
    expect(
      container.querySelector('[data-bot-needs-you]')?.getAttribute('data-bot-needs-you-state')
    ).toBe('waiting')

    fireEvent.submit(input.closest('form')!)
    await waitFor(() => {
      expect(callBotRpc).toHaveBeenLastCalledWith(BOT, 'bots.items.owner.comment', {
        botId: 'bot-1',
        item: 'item-3',
        text: 'Wait until Monday',
        questionId: 'e9'
      })
      expect(
        container.querySelector('[data-bot-needs-you]')?.getAttribute('data-bot-needs-you-state')
      ).toBe('resolved')
    })
  })

  it('renders inline input directly when waiting ask has no predefined options', async () => {
    vi.mocked(callBotRpc).mockResolvedValueOnce({ ok: true })
    mockState.live = makeLiveItem({
      uid: 'item-4',
      waitingAsk: 'e12',
      lastEventId: 'e12',
      question: {
        eventId: 'e12',
        text: 'What version number should we tag?'
      }
    })

    const { container, getByPlaceholderText } = render(
      <NativeChatInlineDecisionCard
        item={{ uid: 'item-4', questionId: 'e12', question: 'What version number should we tag?' }}
        home={BOT}
        itemBot={BOT}
        ownerBotId="bot-1"
      />
    )

    expect(container.querySelectorAll('[data-decision-option]')).toHaveLength(0)
    const input = getByPlaceholderText('Type your answer...')
    fireEvent.change(input, { target: { value: 'v2.0.0' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => {
      expect(callBotRpc).toHaveBeenCalledWith(BOT, 'bots.items.owner.comment', {
        botId: 'bot-1',
        item: 'item-4',
        text: 'v2.0.0',
        questionId: 'e12'
      })
    })
  })

  it('collapses cleanly into a 1-line resolved row when waiting is false', () => {
    mockState.live = makeLiveItem({
      uid: 'item-5',
      status: 'working',
      waitingAsk: undefined,
      lastEventId: 'e15',
      question: null
    })

    const { container, getByText, queryByPlaceholderText } = render(
      <NativeChatInlineDecisionCard
        item={{ uid: 'item-5', questionId: 'e4', question: 'Ship it?' }}
        home={BOT}
        itemBot={BOT}
        ownerBotId="bot-1"
      />
    )

    const resolvedRow = container.querySelector<HTMLButtonElement>('[data-bot-needs-you]')
    expect(resolvedRow?.getAttribute('data-bot-needs-you-state')).toBe('resolved')
    expect(getByText('Answered')).toBeTruthy()
    expect(getByText('Ship it?')).toBeTruthy()
    expect(queryByPlaceholderText('Type your answer...')).toBeNull()

    act(() => {
      fireEvent.click(resolvedRow!)
    })
    expect(openBotItem).toHaveBeenCalledWith(BOT, 'item-5', 'bot-1')
  })
})
