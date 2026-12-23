import { z } from 'zod'
import {
  MAX_SECRET_PROMPT_TIMEOUT_MS,
  type SecretPromptStreamFrame
} from '../../shared/fork/secret-prompt'
import { defineMethod, defineStreamingMethod, InvalidArgumentError } from '../runtime/rpc/core'
import { SecretPromptError, secretPromptService } from './secret-prompt-service'

const SecretFieldSpecSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(['secret', 'text', 'multiline']),
  placeholder: z.string().optional(),
  required: z.boolean().optional()
})

const SecretAskParamsSchema = z.object({
  sessionId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  fields: z.array(SecretFieldSpecSchema).default([]),
  envPaste: z.boolean().optional(),
  targetSummary: z.string().min(1),
  timeoutMs: z.number().int().positive().max(MAX_SECRET_PROMPT_TIMEOUT_MS).optional()
})

const SecretListParamsSchema = z
  .object({
    sessionId: z.string().min(1).optional()
  })
  .optional()

const SecretSubmitParamsSchema = z.object({
  requestId: z.string().min(1),
  values: z.record(z.string(), z.string())
})

const SecretCancelParamsSchema = z.object({
  requestId: z.string().min(1)
})

function mapServiceError(error: unknown): never {
  if (error instanceof SecretPromptError && error.code === 'invalid_argument') {
    throw new InvalidArgumentError(error.message)
  }
  throw error
}

export const FORK_SECRET_PROMPT_METHODS = [
  defineMethod({
    name: 'fork.secret.ask',
    permission: 'workspace',
    share: 'not-shared',
    params: SecretAskParamsSchema,
    handler: async (params, { signal }) => {
      try {
        return await secretPromptService.ask(params, signal)
      } catch (error) {
        mapServiceError(error)
      }
    }
  }),
  defineMethod({
    name: 'fork.secret.list',
    permission: 'workspace',
    share: 'not-shared',
    params: SecretListParamsSchema,
    handler: async (params) => {
      return { prompts: secretPromptService.list(params?.sessionId) }
    }
  }),
  defineMethod({
    name: 'fork.secret.submit',
    permission: 'workspace',
    share: 'not-shared',
    params: SecretSubmitParamsSchema,
    handler: async (params) => {
      try {
        const descriptor = secretPromptService.submit(params.requestId, params.values)
        return { descriptor }
      } catch (error) {
        mapServiceError(error)
      }
    }
  }),
  defineMethod({
    name: 'fork.secret.cancel',
    permission: 'workspace',
    share: 'not-shared',
    params: SecretCancelParamsSchema,
    handler: async (params) => {
      try {
        const descriptor = secretPromptService.cancel(params.requestId)
        return { descriptor }
      } catch (error) {
        mapServiceError(error)
      }
    }
  }),
  defineStreamingMethod({
    name: 'fork.secret.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: SecretListParamsSchema,
    handler: async (params, { runtime, connectionId, signal }, emitAny) => {
      const emit = (frame: SecretPromptStreamFrame): void => emitAny(frame)
      if (signal?.aborted) {
        return
      }
      const sessionId = params?.sessionId
      const subscriptionId = `forkSecret:${connectionId ?? 'local'}:${sessionId ?? '*'}:${Date.now()}:${Math.random()}`
      let closed = false
      let unsubscribe = (): void => {}

      const cleanup = (): void => {
        if (closed) {
          return
        }
        closed = true
        signal?.removeEventListener('abort', handleAbort)
        unsubscribe()
        emit({ type: 'end' })
      }
      function handleAbort(): void {
        runtime.cleanupSubscription(subscriptionId)
      }
      signal?.addEventListener('abort', handleAbort, { once: true })
      runtime.registerSubscriptionCleanup(subscriptionId, cleanup, connectionId)

      if (signal?.aborted || closed) {
        runtime.cleanupSubscription(subscriptionId)
        return
      }

      emit({ type: 'snapshot', prompts: secretPromptService.list(sessionId) })
      unsubscribe = secretPromptService.subscribe(sessionId, (prompts) => {
        if (!closed) {
          emit({ type: 'snapshot', prompts })
        }
      })

      await new Promise<void>((resolve) => {
        if (closed || signal?.aborted) {
          resolve()
          return
        }
        const finish = (): void => resolve()
        signal?.addEventListener('abort', finish, { once: true })
      })
    }
  })
] as const
