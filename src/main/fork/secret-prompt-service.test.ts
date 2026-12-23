import { afterEach, describe, expect, it, vi } from 'vitest'
import { SecretPromptError, SecretPromptService } from './secret-prompt-service'

describe('SecretPromptService', () => {
  const service = new SecretPromptService()

  afterEach(() => {
    service.clearForTests()
    vi.useRealTimers()
  })

  it('tracks pending prompts, resolves caller on submit, and never leaks secret values into descriptors or list', async () => {
    const snapshots: ReturnType<SecretPromptService['list']>[] = []
    const unsubscribe = service.subscribe('session-1', (prompts) => {
      snapshots.push(prompts)
    })

    const askPromise = service.ask({
      sessionId: 'session-1',
      title: 'OpenAI API Key',
      description: 'Needed for embeddings',
      fields: [{ key: 'OPENAI_API_KEY', label: 'OpenAI API key', kind: 'secret', required: true }],
      targetSummary: 'Writes to .env · never logged to chat'
    })

    const pendingList = service.list('session-1')
    expect(pendingList).toHaveLength(1)
    expect(pendingList[0].status).toBe('pending')
    expect(pendingList[0].title).toBe('OpenAI API Key')

    const { requestId } = pendingList[0]
    const secretValue = 'sk-super-secret-value-12345'

    const settledDescriptor = service.submit(requestId, { OPENAI_API_KEY: secretValue })
    expect(settledDescriptor.status).toBe('submitted')
    expect(settledDescriptor.submittedKeys).toEqual(['OPENAI_API_KEY'])
    expect(JSON.stringify(settledDescriptor)).not.toContain(secretValue)

    const resolved = await askPromise
    expect(resolved).toEqual({
      requestId,
      values: { OPENAI_API_KEY: secretValue }
    })

    const afterList = service.list('session-1')
    expect(afterList).toHaveLength(1)
    expect(afterList[0].status).toBe('submitted')
    expect(afterList[0].submittedKeys).toEqual(['OPENAI_API_KEY'])
    expect(JSON.stringify(afterList)).not.toContain(secretValue)
    expect(JSON.stringify(snapshots)).not.toContain(secretValue)
    expect(snapshots.length).toBeGreaterThanOrEqual(2)

    // Re-submitting an already settled prompt must fail cleanly.
    expect(() => service.submit(requestId, { OPENAI_API_KEY: 'again' })).toThrow(SecretPromptError)

    unsubscribe()
  })

  it('rejects awaiting caller and marks descriptor canceled when canceled', async () => {
    const askPromise = service.ask({
      sessionId: 'session-cancel',
      title: 'Database Password',
      fields: [{ key: 'DB_PASS', label: 'Password', kind: 'secret' }],
      targetSummary: 'Pipes to stdin · never logged to chat'
    })

    const [pending] = service.list('session-cancel')
    const settled = service.cancel(pending.requestId)
    expect(settled.status).toBe('canceled')

    await expect(askPromise).rejects.toMatchObject({
      name: 'SecretPromptError',
      code: 'canceled'
    })

    const after = service.list('session-cancel')
    expect(after).toHaveLength(1)
    expect(after[0].status).toBe('canceled')
  })

  it('times out pending prompts and cleans them up automatically', async () => {
    vi.useFakeTimers()

    const askPromise = service.ask({
      sessionId: 'session-timeout',
      title: 'Expiring Token',
      fields: [{ key: 'TOKEN', label: 'Token', kind: 'secret' }],
      targetSummary: 'Writes to .env · never logged to chat',
      timeoutMs: 2_500
    })

    expect(service.list('session-timeout')[0].status).toBe('pending')

    const rejection = expect(askPromise).rejects.toMatchObject({
      name: 'SecretPromptError',
      code: 'timed_out'
    })
    await vi.advanceTimersByTimeAsync(2_500)
    await rejection

    const after = service.list('session-timeout')
    expect(after).toHaveLength(1)
    expect(after[0].status).toBe('timed_out')
    expect(() => service.submit(after[0].requestId, { TOKEN: 'late' })).toThrow(SecretPromptError)
  })

  it('cancels pending prompt when caller AbortSignal aborts', async () => {
    const controller = new AbortController()
    const askPromise = service.ask(
      {
        sessionId: 'session-abort',
        title: 'Abortable Secret',
        envPaste: true,
        fields: [],
        targetSummary: 'Writes to .env · never logged to chat'
      },
      controller.signal
    )

    controller.abort()

    await expect(askPromise).rejects.toMatchObject({
      name: 'SecretPromptError',
      code: 'canceled'
    })
    expect(service.list('session-abort')[0].status).toBe('canceled')
  })
})
