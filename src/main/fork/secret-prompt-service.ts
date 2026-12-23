import { randomUUID } from 'node:crypto'
import {
  DEFAULT_SECRET_PROMPT_TIMEOUT_MS,
  MAX_SECRET_PROMPT_TIMEOUT_MS,
  MAX_SETTLED_PROMPTS_PER_SESSION,
  type SecretPromptAskParams,
  type SecretPromptAskResult,
  type SecretPromptDescriptor
} from '../../shared/fork/secret-prompt'

export type SecretPromptErrorCode = 'canceled' | 'timed_out' | 'not_found' | 'invalid_argument'

export class SecretPromptError extends Error {
  readonly code: SecretPromptErrorCode

  constructor(code: SecretPromptErrorCode, message: string) {
    super(message)
    this.name = 'SecretPromptError'
    this.code = code
  }
}

type PendingEntry = {
  descriptor: SecretPromptDescriptor
  resolve: (result: SecretPromptAskResult) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  cleanupAbort?: () => void
}

type Subscriber = {
  sessionId?: string
  listener: (prompts: SecretPromptDescriptor[]) => void
}

function cloneDescriptor(descriptor: SecretPromptDescriptor): SecretPromptDescriptor {
  return {
    requestId: descriptor.requestId,
    sessionId: descriptor.sessionId,
    title: descriptor.title,
    ...(descriptor.description !== undefined ? { description: descriptor.description } : {}),
    fields: descriptor.fields.map((field) => ({ ...field })),
    ...(descriptor.envPaste !== undefined ? { envPaste: descriptor.envPaste } : {}),
    targetSummary: descriptor.targetSummary,
    createdAt: descriptor.createdAt,
    status: descriptor.status,
    ...(descriptor.submittedKeys ? { submittedKeys: [...descriptor.submittedKeys] } : {})
  }
}

/**
 * Strictly in-memory coordinator for inline main-chat secret prompts.
 * Secret values are never written to disk, SQLite, or descriptors.
 */
export class SecretPromptService {
  private readonly pending = new Map<string, PendingEntry>()
  private readonly settledBySession = new Map<string, SecretPromptDescriptor[]>()
  private readonly subscribers = new Set<Subscriber>()

  ask(params: SecretPromptAskParams, signal?: AbortSignal): Promise<SecretPromptAskResult> {
    if (!params.sessionId.trim()) {
      return Promise.reject(new SecretPromptError('invalid_argument', 'sessionId is required.'))
    }
    if (!params.title.trim()) {
      return Promise.reject(new SecretPromptError('invalid_argument', 'title is required.'))
    }
    if (params.fields.length === 0 && !params.envPaste) {
      return Promise.reject(
        new SecretPromptError('invalid_argument', 'At least one field or envPaste is required.')
      )
    }
    if (signal?.aborted) {
      return Promise.reject(
        new SecretPromptError('canceled', 'Secret prompt was canceled before it started.')
      )
    }

    const requestId = randomUUID()
    const timeoutMs = Math.min(
      Math.max(1, params.timeoutMs ?? DEFAULT_SECRET_PROMPT_TIMEOUT_MS),
      MAX_SECRET_PROMPT_TIMEOUT_MS
    )

    const descriptor: SecretPromptDescriptor = {
      requestId,
      sessionId: params.sessionId,
      title: params.title,
      ...(params.description !== undefined ? { description: params.description } : {}),
      fields: params.fields.map((field) => ({ ...field })),
      ...(params.envPaste ? { envPaste: true } : {}),
      targetSummary: params.targetSummary,
      createdAt: Date.now(),
      status: 'pending'
    }

    return new Promise<SecretPromptAskResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settleWithoutValues(
          requestId,
          'timed_out',
          new SecretPromptError('timed_out', 'Secret prompt timed out waiting for user input.')
        )
      }, timeoutMs)
      timer.unref?.()

      let cleanupAbort: (() => void) | undefined
      if (signal) {
        const onAbort = (): void => {
          this.settleWithoutValues(
            requestId,
            'canceled',
            new SecretPromptError('canceled', 'Secret prompt caller disconnected.')
          )
        }
        signal.addEventListener('abort', onAbort, { once: true })
        cleanupAbort = () => signal.removeEventListener('abort', onAbort)
      }

      this.pending.set(requestId, {
        descriptor,
        resolve,
        reject,
        timer,
        cleanupAbort
      })
      this.notify(descriptor.sessionId)
    })
  }

  submit(requestId: string, values: Record<string, string>): SecretPromptDescriptor {
    const entry = this.pending.get(requestId)
    if (!entry) {
      throw new SecretPromptError(
        'not_found',
        `No pending secret prompt for requestId ${requestId}.`
      )
    }

    this.pending.delete(requestId)
    clearTimeout(entry.timer)
    entry.cleanupAbort?.()

    const deliveredValues: Record<string, string> = {}
    for (const [key, value] of Object.entries(values)) {
      deliveredValues[key] = value
    }
    const submittedKeys = Object.keys(deliveredValues)

    const settled: SecretPromptDescriptor = {
      ...cloneDescriptor(entry.descriptor),
      status: 'submitted',
      submittedKeys
    }
    this.recordSettled(settled)
    this.notify(settled.sessionId)

    // Deliver values exclusively to the blocked caller, retaining no reference here.
    entry.resolve({ requestId, values: deliveredValues })
    return cloneDescriptor(settled)
  }

  cancel(requestId: string): SecretPromptDescriptor {
    const settled = this.settleWithoutValues(
      requestId,
      'canceled',
      new SecretPromptError('canceled', 'Secret prompt was canceled by the user.')
    )
    if (!settled) {
      throw new SecretPromptError(
        'not_found',
        `No pending secret prompt for requestId ${requestId}.`
      )
    }
    return settled
  }

  list(sessionId?: string): SecretPromptDescriptor[] {
    const result: SecretPromptDescriptor[] = []
    for (const entry of this.pending.values()) {
      if (!sessionId || entry.descriptor.sessionId === sessionId) {
        result.push(cloneDescriptor(entry.descriptor))
      }
    }
    if (sessionId) {
      const settled = this.settledBySession.get(sessionId) ?? []
      for (const item of settled) {
        result.push(cloneDescriptor(item))
      }
    } else {
      for (const settledList of this.settledBySession.values()) {
        for (const item of settledList) {
          result.push(cloneDescriptor(item))
        }
      }
    }
    result.sort((a, b) => a.createdAt - b.createdAt)
    return result
  }

  subscribe(
    sessionId: string | undefined,
    listener: (prompts: SecretPromptDescriptor[]) => void
  ): () => void {
    const subscriber: Subscriber = { sessionId, listener }
    this.subscribers.add(subscriber)
    return () => {
      this.subscribers.delete(subscriber)
    }
  }

  clearForTests(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.cleanupAbort?.()
    }
    this.pending.clear()
    this.settledBySession.clear()
    this.subscribers.clear()
  }

  private settleWithoutValues(
    requestId: string,
    status: 'canceled' | 'timed_out',
    error: SecretPromptError
  ): SecretPromptDescriptor | null {
    const entry = this.pending.get(requestId)
    if (!entry) {
      return null
    }
    this.pending.delete(requestId)
    clearTimeout(entry.timer)
    entry.cleanupAbort?.()

    const settled: SecretPromptDescriptor = {
      ...cloneDescriptor(entry.descriptor),
      status
    }
    this.recordSettled(settled)
    this.notify(settled.sessionId)
    entry.reject(error)
    return cloneDescriptor(settled)
  }

  private recordSettled(descriptor: SecretPromptDescriptor): void {
    const existing = this.settledBySession.get(descriptor.sessionId) ?? []
    const next = [...existing, cloneDescriptor(descriptor)]
    if (next.length > MAX_SETTLED_PROMPTS_PER_SESSION) {
      next.splice(0, next.length - MAX_SETTLED_PROMPTS_PER_SESSION)
    }
    this.settledBySession.set(descriptor.sessionId, next)
  }

  private notify(sessionId: string): void {
    for (const subscriber of this.subscribers) {
      if (!subscriber.sessionId || subscriber.sessionId === sessionId) {
        subscriber.listener(this.list(subscriber.sessionId))
      }
    }
  }
}

export const secretPromptService = new SecretPromptService()
