import React from 'react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { isConnectorChatOrigin, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BotChatStatusSlot } from '../bots/BotChatOriginIcon'

/** Minimal leading indicator for flat bot chat rows: keeps connector/automation icons and live
 *  status feedback, while dropping redundant house/speech-bubble chrome on idle chats. */
export function FlatBotChatStatusDot({
  chat
}: {
  chat: Pick<BotChatTreeChat, 'origin' | 'live' | 'homeOf' | 'unread'>
}): React.JSX.Element | null {
  if (isConnectorChatOrigin(chat.origin) || chat.origin === 'automation') {
    return <BotChatStatusSlot chat={chat} />
  }
  if (chat.live === 'replying') {
    return (
      <span aria-hidden className="flex size-3 shrink-0 items-center justify-center">
        <AgentWorkingSpinner size={10} />
      </span>
    )
  }
  if (chat.live === 'needs-you') {
    return (
      <span aria-hidden className="flex size-3 shrink-0 items-center justify-center">
        <span className="block size-1.5 rounded-full bg-agent-question" />
      </span>
    )
  }
  if (chat.unread) {
    return (
      <span aria-hidden className="flex size-3 shrink-0 items-center justify-center">
        <span className="block size-1.5 rounded-full bg-foreground/55" />
      </span>
    )
  }
  return null
}
