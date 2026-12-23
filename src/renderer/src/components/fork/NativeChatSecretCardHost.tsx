import { useCallback, useEffect, useMemo, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  SecretPromptDescriptor,
  SecretPromptListResult,
  SecretPromptStreamFrame
} from '../../../../shared/fork/secret-prompt'
import { NativeChatSecretCard } from './NativeChatSecretCard'

export function NativeChatSecretCardHost({
  sessionId,
  target
}: {
  sessionId: string | null
  target: RuntimeClientTarget
}): React.JSX.Element | null {
  const [prompts, setPrompts] = useState<SecretPromptDescriptor[]>([])
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set())

  const targetKind = target.kind
  const targetEnvId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<RuntimeClientTarget>(
    () =>
      targetKind === 'environment' && targetEnvId
        ? { kind: 'environment', environmentId: targetEnvId }
        : { kind: 'local' },
    [targetEnvId, targetKind]
  )

  useEffect(() => {
    if (!sessionId) {
      setPrompts([])
      return
    }
    let active = true
    let unsubscribe: (() => void) | null = null

    void subscribeRuntimeRpc(
      stableTarget,
      'fork.secret.subscribe',
      { sessionId },
      {
        onEvent: (rawFrame) => {
          const frame = rawFrame as SecretPromptStreamFrame | undefined
          if (active && frame?.type === 'snapshot' && Array.isArray(frame.prompts)) {
            setPrompts(frame.prompts)
          }
        },
        onError: () => {},
        onClose: () => {}
      }
    )
      .then((handle) => {
        if (!active) {
          handle.unsubscribe()
          return
        }
        unsubscribe = handle.unsubscribe
      })
      .catch(() => {
        void callRuntimeRpc<SecretPromptListResult>(
          stableTarget,
          'fork.secret.list',
          { sessionId },
          { background: true }
        )
          .then((res) => {
            if (active && Array.isArray(res?.prompts)) {
              setPrompts(res.prompts)
            }
          })
          .catch(() => {})
      })

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [sessionId, stableTarget])

  const handleSubmit = useCallback(
    async (requestId: string, values: Record<string, string>) => {
      await callRuntimeRpc(stableTarget, 'fork.secret.submit', { requestId, values })
    },
    [stableTarget]
  )

  const handleCancel = useCallback(
    async (requestId: string) => {
      await callRuntimeRpc(stableTarget, 'fork.secret.cancel', { requestId })
    },
    [stableTarget]
  )

  const handleDismiss = useCallback((requestId: string) => {
    setDismissedIds((prev) => new Set(prev).add(requestId))
  }, [])

  const visiblePrompts = useMemo(
    () =>
      prompts.filter(
        (prompt) => prompt.status === 'pending' || !dismissedIds.has(prompt.requestId)
      ),
    [dismissedIds, prompts]
  )

  if (!sessionId || visiblePrompts.length === 0) {
    return null
  }

  return (
    <div data-native-chat-dock-contents className="shrink-0 bg-chat-pane px-3 pt-2 sm:px-4">
      <div className="mx-auto w-full max-w-(--chat-content-max-width) space-y-2">
        {visiblePrompts.map((prompt) => (
          <NativeChatSecretCard
            key={prompt.requestId}
            prompt={prompt}
            onSubmit={handleSubmit}
            onCancel={handleCancel}
            onDismiss={handleDismiss}
          />
        ))}
      </div>
    </div>
  )
}
