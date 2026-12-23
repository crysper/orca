import React from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { useBotNewChatLaunch } from '../bots/use-bot-new-chat-launch'

/** Subtle one-click "+" button on a bot's sidebar row that immediately starts a fresh chat. */
export function BotSidebarNewChatButton({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const { startSideChat } = useBotNewChatLaunch(bot)
  const label = t('bots.chats.newChat', 'New chat')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost-on-accent"
          size="icon-xs"
          aria-label={label}
          className="size-5 text-muted-foreground hover:text-foreground"
          onClick={(event) => {
            event.stopPropagation()
            startSideChat(bot.agent)
          }}
          onKeyDown={(event) => {
            event.stopPropagation()
          }}
        >
          <Plus className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}
