import {
  botItemQuestionLine,
  botItemQuickReplyText,
  type BotItemDecision,
  type BotItemQuestionShape
} from '../../../../shared/bots/bot-item-ask'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { NativeChatBotAskedItem } from '../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'

export type DecisionCardOption = {
  /** Original raw label sent back to the RPC when picked. */
  rawLabel: string
  /** Cleaned label with redundant `(Recommended)` / `Recommended:` markers stripped. */
  displayLabel: string
  /** Optional supporting detail for the option. */
  detail?: string
  /** Whether this option is recommended via metadata or label text. */
  recommended: boolean
  /** Exact comment text submitted to `bots.items.owner.comment`. */
  submitText: string
}

export type InlineDecisionView = {
  /** Primary question text to display in the card body. */
  questionText: string
  /** Single-line summary used in the collapsed resolved row and aria labels. */
  questionLine: string
  /** Optional background context above the question when distinct from the question text. */
  contextText: string | null
  /** Muted item title shown in the card header when distinct from the question. */
  itemTitle: string | null
  /** Structured quick-reply options for the active waiting ask. */
  options: DecisionCardOption[]
  /** Effective ask event ID to attach as `questionId` on the comment RPC. */
  effectiveQuestionId: string | undefined
}

const PAREN_RECOMMENDED_RE = /\s*[([](?:\s*recommended\s*)[)\]]\s*/gi
const LEADING_RECOMMENDED_RE = /^\s*recommended\s*[:\-–—]\s*/i
const TRAILING_RECOMMENDED_RE = /\s*[-–—:]\s*recommended\s*$/i
const WORD_RECOMMENDED_RE = /\brecommended\b/i

/** Detects recommended options from metadata or text and strips redundant wrapper markers. */
export function parseRecommendedOptionLabel(
  label: string,
  flagRecommended = false
): { displayLabel: string; recommended: boolean } {
  const trimmed = label.trim()
  let cleaned = trimmed
  let detected = flagRecommended

  if (PAREN_RECOMMENDED_RE.test(cleaned)) {
    detected = true
    PAREN_RECOMMENDED_RE.lastIndex = 0
    cleaned = cleaned.replace(PAREN_RECOMMENDED_RE, ' ')
  }
  if (LEADING_RECOMMENDED_RE.test(cleaned)) {
    detected = true
    cleaned = cleaned.replace(LEADING_RECOMMENDED_RE, '')
  }
  if (TRAILING_RECOMMENDED_RE.test(cleaned)) {
    detected = true
    cleaned = cleaned.replace(TRAILING_RECOMMENDED_RE, '')
  }
  if (!detected && WORD_RECOMMENDED_RE.test(cleaned)) {
    detected = true
  }

  cleaned = cleaned.replace(/\s{2,}/g, ' ').trim()
  return {
    displayLabel: cleaned || trimmed,
    recommended: detected
  }
}

function decisionForAsk(
  item: NativeChatBotAskedItem,
  live: BotItem | null
): { decisions: readonly BotItemDecision[]; questionText: string; contextText: string | null } {
  const liveQuestion = live?.question ?? null
  const matchesAsk =
    liveQuestion !== null &&
    (!item.questionId ||
      liveQuestion.eventId === item.questionId ||
      live?.waitingAsk === item.questionId)

  if (!matchesAsk || !liveQuestion) {
    return { decisions: [], questionText: item.question, contextText: null }
  }

  const decisions = liveQuestion.decisions ?? []
  const primary = decisions[0]
  if (primary) {
    const gist = liveQuestion.gist?.trim() ?? ''
    const primaryLine = botItemQuestionLine(primary.question) || primary.question
    const contextText = gist && gist !== primaryLine ? gist : null
    return {
      decisions,
      questionText: primary.question,
      contextText
    }
  }

  return {
    decisions: [],
    questionText: liveQuestion.text.trim() || item.question,
    contextText: null
  }
}

/** Extracts display text, options, and RPC target for an inline decision card. */
export function buildInlineDecisionView(
  item: NativeChatBotAskedItem,
  live: BotItem | null
): InlineDecisionView {
  const { decisions, questionText, contextText } = decisionForAsk(item, live)
  const questionLine =
    botItemQuestionLine(questionText) || botItemQuestionLine(item.question) || item.question
  const rawTitle = live?.title?.trim() ?? ''
  const itemTitle = rawTitle && rawTitle !== questionLine ? rawTitle : null

  const primary = decisions[0]
  const shape: BotItemQuestionShape = {
    body: contextText ?? '',
    decisions: [...decisions]
  }
  const options: DecisionCardOption[] = primary
    ? primary.replies.map((reply) => {
        const parsed = parseRecommendedOptionLabel(reply.label, reply.recommended)
        return {
          rawLabel: reply.label,
          displayLabel: parsed.displayLabel,
          ...(reply.detail ? { detail: reply.detail } : {}),
          recommended: parsed.recommended,
          submitText: botItemQuickReplyText(shape, primary, reply)
        }
      })
    : []

  const effectiveQuestionId = item.questionId ?? live?.waitingAsk ?? live?.question?.eventId

  return {
    questionText,
    questionLine,
    contextText,
    itemTitle,
    options,
    effectiveQuestionId
  }
}

/** Session-scoped cache of answers submitted inline so collapsed resolved rows keep their snippet. */
const inlineSubmittedAnswers = new Map<string, string>()

export function inlineDecisionAnswerKey(uid: string, questionId?: string): string {
  return `${uid}\u0000${questionId ?? ''}`
}

export function rememberInlineDecisionAnswer(
  uid: string,
  questionId: string | undefined,
  answer: string
): void {
  inlineSubmittedAnswers.set(inlineDecisionAnswerKey(uid, questionId), answer)
}

export function getRememberedInlineDecisionAnswer(uid: string, questionId?: string): string | null {
  return inlineSubmittedAnswers.get(inlineDecisionAnswerKey(uid, questionId)) ?? null
}

export function clearRememberedInlineDecisionAnswers(): void {
  inlineSubmittedAnswers.clear()
}
