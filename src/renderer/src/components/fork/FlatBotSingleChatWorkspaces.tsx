import type React from 'react'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { useTranslate } from '@/i18n/use-translate'
import { botSidebarWorkerPagingLabel } from '../../../../shared/bots/bot-sidebar-tree'
import type { SingleFlatBotChatDirectWorkspaces } from '../../../../shared/fork/flat-bot-sidebar'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotChatPaging } from '../bots/BotChatRowControls'
import type { BotWorkerLines } from '../bots/use-bot-worker-lines'

/** Renders a sole active chat's worker workspaces directly under the bot row without a duplicate chat sub-row. */
export function FlatBotSingleChatWorkspaces({
  hostId,
  lifted,
  workerLines,
  lineageChildrenByParentIdentity,
  onStep,
  onOpen
}: {
  hostId: string
  lifted: SingleFlatBotChatDirectWorkspaces<Worktree>
  workerLines: BotWorkerLines
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  onStep: (chatId: string, steps: number) => void
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (lifted.workspaces.length === 0) {
    return null
  }
  return (
    <div className="contents">
      <AttachedWorktreeCards
        roots={lifted.workspaces}
        lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
        compactLine
        lineOwnerHostId={hostId}
        {...workerLines}
        onOpen={onOpen}
      />
      <BotChatPaging
        more={
          lifted.paging
            ? [
                {
                  label: botSidebarWorkerPagingLabel(t, lifted.paging),
                  onClick: () => onStep(lifted.chatId, lifted.steps + 1)
                }
              ]
            : []
        }
        onFewer={lifted.steps > 0 ? () => onStep(lifted.chatId, 0) : null}
        className="pr-2 pb-1 pl-4.75"
      />
    </div>
  )
}
