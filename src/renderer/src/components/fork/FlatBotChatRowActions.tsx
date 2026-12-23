import type React from 'react'
import { Archive } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BotChatMoreButton, botChatHasMenu } from '../bots/BotChatRowMenu'

/** Hover-revealed 1-click Archive icon button beside the ⋯ menu on flat sidebar chat rows. */
export function FlatBotChatRowActions({
  bot,
  chat,
  foldable,
  onOpen,
  onArchive
}: {
  bot: Bot
  chat: BotChatTreeChat
  foldable: boolean
  onOpen: () => void
  onArchive: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!botChatHasMenu(chat)) {
    return null
  }
  const archiveLabel = t('bots.chats.archive', 'Archive chat')
  return (
    <span className={cn('flex items-center gap-0.5', !foldable && '-mr-1.25')}>
      {chat.chatId ? (
        <Button
          variant="ghost-on-accent"
          size="icon-xs"
          aria-label={archiveLabel}
          title={archiveLabel}
          className="relative"
          onClick={(event) => {
            event.stopPropagation()
            onArchive()
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Archive className="size-3.5" />
        </Button>
      ) : null}
      <BotChatMoreButton
        bot={bot}
        chat={chat}
        onOpen={onOpen}
        onArchive={chat.chatId ? onArchive : undefined}
        className="opacity-100"
      />
    </span>
  )
}
