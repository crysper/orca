import { useCallback, useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { Check, Eye, EyeOff, Lock, ShieldCheck, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  NativeChatCardActions,
  NativeChatCardFrame,
  NativeChatCardStatus
} from '@/components/native-chat/NativeChatCardFrame'
import { parseEnvPaste, type SecretPromptDescriptor } from '../../../../shared/fork/secret-prompt'

export { NativeChatSecretCardHost } from './NativeChatSecretCardHost'

const MASKED_TEXTAREA_STYLE: CSSProperties = {
  WebkitTextSecurity: 'disc'
} as CSSProperties

const FIELD_INPUT_CLASS =
  'h-8 w-full rounded-md border border-input bg-background px-2.5 pr-9 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const TEXTAREA_CLASS =
  'w-full rounded-md border border-input bg-background px-2.5 py-1.5 pr-9 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export type NativeChatSecretCardProps = {
  prompt: SecretPromptDescriptor
  onSubmit: (requestId: string, values: Record<string, string>) => Promise<void> | void
  onCancel: (requestId: string) => Promise<void> | void
  onDismiss?: (requestId: string) => void
}

function SecretSettledPill({
  prompt,
  onDismiss
}: {
  prompt: SecretPromptDescriptor
  onDismiss?: (requestId: string) => void
}): React.JSX.Element {
  const submittedLabel =
    prompt.submittedKeys && prompt.submittedKeys.length > 0
      ? `Provided securely: ${prompt.submittedKeys.join(', ')}`
      : 'Provided securely'
  const pillText =
    prompt.status === 'submitted'
      ? submittedLabel
      : prompt.status === 'timed_out'
        ? `Timed out: ${prompt.title}`
        : `Canceled: ${prompt.title}`

  return (
    <div
      role="status"
      data-secret-prompt-pill={prompt.status}
      className="mx-auto flex w-full max-w-(--chat-content-max-width) items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-xs"
    >
      {prompt.status === 'submitted' ? (
        <Check className="size-3.5 shrink-0 text-status-success" aria-hidden />
      ) : (
        <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate">{pillText}</span>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => onDismiss(prompt.requestId)}
          className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}

export function NativeChatSecretCard({
  prompt,
  onSubmit,
  onCancel,
  onDismiss
}: NativeChatSecretCardProps): React.JSX.Element {
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [envPasteText, setEnvPasteText] = useState('')
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({})
  const [envPasteRevealed, setEnvPasteRevealed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const isEnvPasteMode = Boolean(prompt.envPaste) && prompt.fields.length === 0

  const clearSensitiveState = useCallback(() => {
    setFieldValues({})
    setEnvPasteText('')
    setRevealedFields({})
    setEnvPasteRevealed(false)
  }, [])

  const parsedEnvCount = useMemo(
    () => (isEnvPasteMode ? Object.keys(parseEnvPaste(envPasteText)).length : 0),
    [envPasteText, isEnvPasteMode]
  )

  const canSubmit = useMemo(() => {
    if (submitting) {
      return false
    }
    if (isEnvPasteMode) {
      return parsedEnvCount > 0
    }
    return prompt.fields.every(
      (field) => field.required === false || (fieldValues[field.key] ?? '').length > 0
    )
  }, [fieldValues, isEnvPasteMode, parsedEnvCount, prompt.fields, submitting])

  const handleSubmit = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault()
      if (!canSubmit) {
        return
      }
      setSubmitting(true)
      setErrorMessage(null)
      const payload: Record<string, string> = isEnvPasteMode
        ? parseEnvPaste(envPasteText)
        : Object.fromEntries(
            prompt.fields.map((field) => [field.key, fieldValues[field.key] ?? ''])
          )

      clearSensitiveState()
      try {
        await onSubmit(prompt.requestId, payload)
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to submit secrets.')
      } finally {
        setSubmitting(false)
      }
    },
    [
      canSubmit,
      clearSensitiveState,
      envPasteText,
      fieldValues,
      isEnvPasteMode,
      onSubmit,
      prompt.fields,
      prompt.requestId
    ]
  )

  const handleCancel = useCallback(async () => {
    if (submitting) {
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    clearSensitiveState()
    try {
      await onCancel(prompt.requestId)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to cancel secret prompt.')
    } finally {
      setSubmitting(false)
    }
  }, [clearSensitiveState, onCancel, prompt.requestId, submitting])

  if (prompt.status !== 'pending') {
    return <SecretSettledPill prompt={prompt} onDismiss={onDismiss} />
  }

  return (
    <form
      onSubmit={handleSubmit}
      autoComplete="off"
      data-secret-prompt-card={prompt.requestId}
      className="mx-auto w-full max-w-(--chat-content-max-width)"
    >
      <NativeChatCardFrame
        avatar={
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
            <Lock className="size-4" aria-hidden />
          </div>
        }
        heading={
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
            {prompt.targetSummary}
          </span>
        }
        status={<NativeChatCardStatus tone="warning">Secure input</NativeChatCardStatus>}
        title={prompt.title}
        footer={
          <NativeChatCardActions>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={handleCancel}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!canSubmit}>
              Submit securely
            </Button>
          </NativeChatCardActions>
        }
      >
        {prompt.description ? (
          <p className="mt-1 text-xs text-muted-foreground">{prompt.description}</p>
        ) : null}

        <div className="mt-3 space-y-2.5">
          {isEnvPasteMode ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`secret-env-paste-${prompt.requestId}`}
                  className="text-xs font-medium text-foreground"
                >
                  .env entries (KEY=VALUE)
                </label>
                <button
                  type="button"
                  aria-label={envPasteRevealed ? 'Hide .env entries' : 'Show .env entries'}
                  onClick={() => setEnvPasteRevealed((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {envPasteRevealed ? (
                    <EyeOff className="size-3.5" aria-hidden />
                  ) : (
                    <Eye className="size-3.5" aria-hidden />
                  )}
                  <span>{envPasteRevealed ? 'Hide' : 'Show'}</span>
                </button>
              </div>
              <textarea
                id={`secret-env-paste-${prompt.requestId}`}
                rows={4}
                value={envPasteText}
                onChange={(event) => setEnvPasteText(event.target.value)}
                placeholder={'API_KEY=...\nSECRET_TOKEN=...'}
                spellCheck={false}
                autoComplete="off"
                style={envPasteRevealed ? undefined : MASKED_TEXTAREA_STYLE}
                className={TEXTAREA_CLASS}
              />
            </div>
          ) : (
            prompt.fields.map((field, index) => {
              const inputId = `secret-field-${prompt.requestId}-${field.key}`
              const value = fieldValues[field.key] ?? ''
              const revealed = Boolean(revealedFields[field.key])
              const toggleReveal = () =>
                setRevealedFields((prev) => ({ ...prev, [field.key]: !prev[field.key] }))

              return (
                <div key={field.key} className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <label htmlFor={inputId} className="text-xs font-medium text-foreground">
                      {field.label}
                    </label>
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {field.key}
                    </code>
                  </div>

                  {field.kind === 'multiline' ? (
                    <div className="relative">
                      <textarea
                        id={inputId}
                        rows={3}
                        autoFocus={index === 0}
                        value={value}
                        onChange={(event) =>
                          setFieldValues((prev) => ({ ...prev, [field.key]: event.target.value }))
                        }
                        placeholder={field.placeholder}
                        spellCheck={false}
                        autoComplete="off"
                        style={revealed ? undefined : MASKED_TEXTAREA_STYLE}
                        className={TEXTAREA_CLASS}
                      />
                      <button
                        type="button"
                        aria-label={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
                        onClick={toggleReveal}
                        className="absolute right-2 top-2 inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {revealed ? (
                          <EyeOff className="size-3.5" aria-hidden />
                        ) : (
                          <Eye className="size-3.5" aria-hidden />
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="relative flex items-center">
                      <input
                        id={inputId}
                        type={field.kind === 'secret' && !revealed ? 'password' : 'text'}
                        autoFocus={index === 0}
                        value={value}
                        onChange={(event) =>
                          setFieldValues((prev) => ({ ...prev, [field.key]: event.target.value }))
                        }
                        placeholder={field.placeholder}
                        spellCheck={false}
                        autoComplete="off"
                        className={FIELD_INPUT_CLASS}
                      />
                      {field.kind === 'secret' ? (
                        <button
                          type="button"
                          aria-label={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
                          onClick={toggleReveal}
                          className="absolute right-1.5 inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          {revealed ? (
                            <EyeOff className="size-3.5" aria-hidden />
                          ) : (
                            <Eye className="size-3.5" aria-hidden />
                          )}
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {errorMessage ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {errorMessage}
          </p>
        ) : null}
      </NativeChatCardFrame>
    </form>
  )
}
