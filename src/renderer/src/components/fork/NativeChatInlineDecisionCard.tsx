import { useCallback, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Check, LoaderCircle, SendHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import type { NativeChatBotAskedItem } from '../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import {
  NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS,
  NATIVE_CHAT_TIMELINE_ROW_CLASS,
  NATIVE_CHAT_TIMELINE_ROW_INTERACTIVE_CLASS,
  NativeChatTimelineRightSlot
} from '../native-chat/messages/events/native-chat-timeline-row'
import {
  isBotAskedItemWaiting,
  useBotItemLiveRead
} from '../native-chat/bot-items/bot-item-live-read'
import {
  buildInlineDecisionView,
  getRememberedInlineDecisionAnswer,
  rememberInlineDecisionAnswer
} from './decision-card-options'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function NativeChatInlineDecisionCard({
  item,
  home,
  itemBot,
  ownerBotId
}: {
  item: NativeChatBotAskedItem
  home: BotRef | null
  itemBot: BotRef | null
  ownerBotId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const live = useBotItemLiveRead(itemBot, item.uid)
  const [optimisticAnswer, setOptimisticAnswer] = useState<string | null>(() =>
    getRememberedInlineDecisionAnswer(item.uid, item.questionId)
  )
  const [submittingKey, setSubmittingKey] = useState<string | null>(null)
  const [customText, setCustomText] = useState('')

  const hostWaiting = isBotAskedItemWaiting(item, live)
  const waiting = hostWaiting && optimisticAnswer === null
  const view = buildInlineDecisionView(item, live)
  const openItem = home ? () => openBotItem(home, item.uid, ownerBotId) : null
  const isSubmitting = submittingKey !== null
  const isLoadingOptions = waiting && itemBot !== null && live === null

  const submitAnswer = useCallback(
    async (text: string, displaySnippet: string, key: string): Promise<void> => {
      const trimmed = text.trim()
      if (!trimmed || !itemBot || isSubmitting) {
        return
      }
      setSubmittingKey(key)
      try {
        await callBotRpc(itemBot, 'bots.items.owner.comment', {
          botId: itemBot.id,
          item: item.uid,
          text: trimmed,
          ...(view.effectiveQuestionId ? { questionId: view.effectiveQuestionId } : {})
        })
        rememberInlineDecisionAnswer(item.uid, item.questionId, displaySnippet)
        setOptimisticAnswer(displaySnippet)
        setCustomText('')
      } catch (error) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : t('components.native-chat.needsYou.submitError', 'Failed to send answer')
        toast.error(message)
      } finally {
        setSubmittingKey(null)
      }
    },
    [isSubmitting, item.questionId, item.uid, itemBot, t, view.effectiveQuestionId]
  )

  const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (
      isSubmitting ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      view.options.length === 0 ||
      isEditableTarget(event.target)
    ) {
      return
    }
    if (/^[1-9]$/.test(event.key)) {
      const index = Number(event.key) - 1
      const option = view.options[index]
      if (option) {
        event.preventDefault()
        void submitAnswer(option.submitText, option.displayLabel, `option-${index}`)
      }
    }
  }

  const handleCustomSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const trimmed = customText.trim()
    if (!trimmed) {
      return
    }
    void submitAnswer(trimmed, trimmed, 'custom')
  }

  if (!waiting) {
    const statusLabel = t('components.native-chat.needsYou.answered', 'Answered')
    const chosenSnippet =
      optimisticAnswer ?? getRememberedInlineDecisionAnswer(item.uid, item.questionId)
    const content = (
      <>
        <span aria-hidden className={NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS}>
          <Check className="size-3.5 text-chat-foreground-faint" />
        </span>
        <span className="shrink-0 whitespace-nowrap text-xs text-chat-foreground-faint">
          {statusLabel}
        </span>
        <span
          title={item.question}
          className="min-w-0 grow basis-0 truncate text-sm text-chat-foreground-faint"
        >
          {view.questionLine}
        </span>
        {chosenSnippet ? (
          <span
            title={chosenSnippet}
            className="max-w-[40%] shrink-0 truncate rounded bg-muted px-1.5 py-0.5 text-xs text-chat-foreground-faint"
          >
            {chosenSnippet}
          </span>
        ) : null}
        {openItem ? <NativeChatTimelineRightSlot kind="open" revealOnHover /> : null}
      </>
    )
    const rowClass = cn(
      NATIVE_CHAT_TIMELINE_ROW_CLASS,
      openItem &&
        cn(
          NATIVE_CHAT_TIMELINE_ROW_INTERACTIVE_CLASS,
          'cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
        )
    )
    return (
      <div className="mx-auto w-full max-w-(--chat-content-max-width)">
        {openItem ? (
          <button
            type="button"
            data-bot-needs-you=""
            data-bot-needs-you-state="resolved"
            aria-label={`${statusLabel}: ${view.questionLine}`}
            className={rowClass}
            onClick={openItem}
          >
            {content}
          </button>
        ) : (
          <div data-bot-needs-you="" data-bot-needs-you-state="resolved" className={rowClass}>
            {content}
          </div>
        )}
      </div>
    )
  }

  const statusLabel = t('components.native-chat.needsYou.tag', 'Needs you')
  const headerContent = (
    <>
      <span aria-hidden className={NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS}>
        <span className="size-2.5 rounded-full bg-agent-question" />
      </span>
      <span className="shrink-0 whitespace-nowrap text-xs font-medium text-agent-question-text dark:text-agent-question">
        {statusLabel}
      </span>
      {view.itemTitle ? (
        <span
          title={view.itemTitle}
          className="min-w-0 grow basis-0 truncate text-xs text-muted-foreground"
        >
          {view.itemTitle}
        </span>
      ) : (
        <span className="grow" />
      )}
      {openItem ? <NativeChatTimelineRightSlot kind="open" revealOnHover={false} /> : null}
    </>
  )

  const headerClass = cn(
    'group/timeline-row flex w-full items-center gap-2 rounded-t-xl border-b border-border/70 px-3 py-2 text-left transition-colors',
    openItem &&
      'cursor-pointer hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
  )

  return (
    <div
      data-inline-decision-card=""
      role="group"
      aria-label={`${statusLabel}: ${view.questionLine}`}
      onKeyDown={handleCardKeyDown}
      className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width) rounded-xl border border-border [--card:color-mix(in_srgb,var(--chat-source-foreground)_var(--chat-user-mix),var(--chat-canvas))] [--muted:color-mix(in_srgb,var(--chat-source-foreground)_7%,var(--card))] bg-card text-sm text-card-foreground shadow-xs"
    >
      {openItem ? (
        <button
          type="button"
          data-bot-needs-you=""
          data-bot-needs-you-state="waiting"
          aria-label={`${statusLabel}: ${view.questionLine}`}
          className={headerClass}
          onClick={openItem}
        >
          {headerContent}
        </button>
      ) : (
        <div data-bot-needs-you="" data-bot-needs-you-state="waiting" className={headerClass}>
          {headerContent}
        </div>
      )}

      <div className="space-y-2.5 px-3.5 py-3">
        {view.contextText ? (
          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
            {view.contextText}
          </p>
        ) : null}

        <p className="whitespace-pre-wrap break-words text-sm font-medium leading-snug text-chat-foreground-strong">
          {view.questionText}
        </p>

        {isLoadingOptions ? (
          <div
            aria-busy="true"
            aria-label={t('components.native-chat.needsYou.loadingOptions', 'Loading options')}
            className="space-y-1.5"
          >
            <div className="h-9 w-full animate-pulse rounded-lg bg-muted/80" />
            <div className="h-9 w-4/5 animate-pulse rounded-lg bg-muted/60" />
          </div>
        ) : null}

        {view.options.length > 0 ? (
          <div className="flex flex-col gap-1.5" role="list">
            {view.options.map((option, index) => {
              const optionKey = `option-${index}`
              const optionSubmitting = submittingKey === optionKey
              return (
                <button
                  key={`${option.rawLabel}-${index}`}
                  type="button"
                  disabled={isSubmitting || !itemBot}
                  data-decision-option=""
                  data-recommended={option.recommended ? 'true' : 'false'}
                  onClick={() =>
                    void submitAnswer(option.submitText, option.displayLabel, optionKey)
                  }
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60',
                    option.recommended
                      ? 'border-theme-accent/45 bg-theme-accent/[0.07] hover:bg-theme-accent/[0.12]'
                      : 'border-border bg-background/60 hover:bg-foreground/[0.04] dark:bg-background/30 dark:hover:bg-foreground/[0.06]'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-medium tabular-nums',
                      option.recommended
                        ? 'border-theme-accent/40 bg-theme-accent/15 text-theme-accent'
                        : 'border-border bg-muted text-muted-foreground'
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="break-words text-[13px] font-medium leading-snug text-foreground">
                        {option.displayLabel}
                      </span>
                      {option.recommended ? (
                        <span className="inline-flex shrink-0 items-center rounded-full bg-theme-accent/15 px-2 py-0.5 text-[11px] font-medium text-theme-accent">
                          {t('components.native-chat.needsYou.recommended', 'Recommended')}
                        </span>
                      ) : null}
                    </span>
                    {option.detail ? (
                      <span className="mt-0.5 block break-words text-xs leading-relaxed text-muted-foreground">
                        {option.detail}
                      </span>
                    ) : null}
                  </span>
                  {optionSubmitting ? (
                    <LoaderCircle
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground"
                    />
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}

        {itemBot ? (
          <form onSubmit={handleCustomSubmit} className="flex items-center gap-1.5 pt-0.5">
            <input
              type="text"
              value={customText}
              disabled={isSubmitting}
              onChange={(event) => setCustomText(event.target.value)}
              placeholder={
                view.options.length > 0
                  ? t(
                      'components.native-chat.needsYou.customPlaceholder',
                      'Or type a custom answer...'
                    )
                  : t('components.native-chat.needsYou.replyPlaceholder', 'Type your answer...')
              }
              aria-label={t('components.native-chat.needsYou.customLabel', 'Custom answer')}
              className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background/70 px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:bg-background/40"
            />
            <button
              type="submit"
              disabled={isSubmitting || customText.trim().length === 0}
              aria-label={t('components.native-chat.needsYou.send', 'Send answer')}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border bg-muted px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {submittingKey === 'custom' ? (
                <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
              ) : (
                <SendHorizontal aria-hidden className="size-3.5" />
              )}
              <span>{t('components.native-chat.needsYou.sendShort', 'Send')}</span>
            </button>
          </form>
        ) : null}
      </div>
    </div>
  )
}
