// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SecretPromptDescriptor } from '../../../../shared/fork/secret-prompt'
import { NativeChatSecretCard, NativeChatSecretCardHost } from './NativeChatSecretCard'

const rpcMocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn(),
  subscribeRuntimeRpc: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: rpcMocks.callRuntimeRpc
}))

vi.mock('@/runtime/rpc/subscriptions/runtime-rpc-subscribe', () => ({
  subscribeRuntimeRpc: rpcMocks.subscribeRuntimeRpc
}))

const basePrompt: SecretPromptDescriptor = {
  requestId: 'req-123',
  sessionId: 'session-abc',
  title: 'OpenAI Credentials',
  description: 'Enter your API key to continue.',
  fields: [{ key: 'OPENAI_API_KEY', label: 'OpenAI API key', kind: 'secret', required: true }],
  targetSummary: 'Writes to .env · never logged to chat',
  createdAt: 1_700_000_000_000,
  status: 'pending'
}

describe('NativeChatSecretCard', () => {
  afterEach(() => {
    cleanup()
    rpcMocks.callRuntimeRpc.mockReset()
    rpcMocks.subscribeRuntimeRpc.mockReset()
  })

  it('renders masked password field, toggles visibility with eye button, submits and clears input state', async () => {
    const onSubmit = vi.fn(async () => {})
    const onCancel = vi.fn(async () => {})

    render(<NativeChatSecretCard prompt={basePrompt} onSubmit={onSubmit} onCancel={onCancel} />)

    expect(screen.getByText('OpenAI Credentials')).toBeTruthy()
    expect(screen.getByText('Writes to .env · never logged to chat')).toBeTruthy()

    const input = screen.getByLabelText('OpenAI API key') as HTMLInputElement
    expect(input.type).toBe('password')

    const toggleButton = screen.getByRole('button', { name: 'Show OpenAI API key' })
    fireEvent.click(toggleButton)
    expect(input.type).toBe('text')

    const hideButton = screen.getByRole('button', { name: 'Hide OpenAI API key' })
    fireEvent.click(hideButton)
    expect(input.type).toBe('password')

    fireEvent.change(input, { target: { value: 'sk-top-secret-42' } })
    expect(input.value).toBe('sk-top-secret-42')

    fireEvent.click(screen.getByRole('button', { name: 'Submit securely' }))

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith('req-123', { OPENAI_API_KEY: 'sk-top-secret-42' })
    })
    expect(input.value).toBe('')
  })

  it('calls onCancel and clears typed input state when Cancel is clicked', async () => {
    const onSubmit = vi.fn(async () => {})
    const onCancel = vi.fn(async () => {})

    render(<NativeChatSecretCard prompt={basePrompt} onSubmit={onSubmit} onCancel={onCancel} />)

    const input = screen.getByLabelText('OpenAI API key') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'sk-abandoned' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(onCancel).toHaveBeenCalledWith('req-123')
    })
    expect(input.value).toBe('')
  })

  it('renders confirmation pill with submitted key names and supports dismiss', () => {
    const onDismiss = vi.fn()
    render(
      <NativeChatSecretCard
        prompt={{
          ...basePrompt,
          status: 'submitted',
          submittedKeys: ['OPENAI_API_KEY', 'ORG_ID']
        }}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onDismiss={onDismiss}
      />
    )

    expect(screen.getByText('Provided securely: OPENAI_API_KEY, ORG_ID')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalledWith('req-123')
  })

  it('NativeChatSecretCardHost subscribes and invokes fork.secret.submit and fork.secret.cancel', async () => {
    rpcMocks.callRuntimeRpc.mockResolvedValue({
      descriptor: { ...basePrompt, status: 'submitted' }
    })
    rpcMocks.subscribeRuntimeRpc.mockImplementation(
      async (
        _target: unknown,
        _method: unknown,
        _params: unknown,
        handlers: { onEvent: (frame: unknown) => void }
      ) => {
        handlers.onEvent({ type: 'snapshot', prompts: [basePrompt] })
        return { unsubscribe: vi.fn() }
      }
    )

    render(<NativeChatSecretCardHost sessionId="session-abc" target={{ kind: 'local' }} />)

    const input = (await screen.findByLabelText('OpenAI API key')) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'sk-host-secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit securely' }))

    await waitFor(() => {
      expect(rpcMocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'fork.secret.submit',
        {
          requestId: 'req-123',
          values: { OPENAI_API_KEY: 'sk-host-secret' }
        }
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(rpcMocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'fork.secret.cancel',
        { requestId: 'req-123' }
      )
    })
  })
})
