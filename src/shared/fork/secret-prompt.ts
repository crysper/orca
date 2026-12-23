export type SecretFieldKind = 'secret' | 'text' | 'multiline'

export type SecretFieldSpec = {
  key: string
  label: string
  kind: SecretFieldKind
  placeholder?: string
  required?: boolean
}

export type SecretPromptStatus = 'pending' | 'submitted' | 'canceled' | 'timed_out'

/**
 * Metadata-only descriptor shared between main, CLI, and renderer.
 * SECURITY INVARIANT: Never include secret values in this structure.
 */
export type SecretPromptDescriptor = {
  requestId: string
  sessionId: string
  title: string
  description?: string
  fields: SecretFieldSpec[]
  envPaste?: boolean
  targetSummary: string
  createdAt: number
  status: SecretPromptStatus
  submittedKeys?: string[]
}

export type SecretPromptAskParams = {
  sessionId: string
  title: string
  description?: string
  fields: SecretFieldSpec[]
  envPaste?: boolean
  targetSummary: string
  timeoutMs?: number
}

export type SecretPromptAskResult = {
  requestId: string
  values: Record<string, string>
}

export type SecretPromptListParams = {
  sessionId?: string
}

export type SecretPromptListResult = {
  prompts: SecretPromptDescriptor[]
}

export type SecretPromptSubmitParams = {
  requestId: string
  values: Record<string, string>
}

export type SecretPromptSubmitResult = {
  descriptor: SecretPromptDescriptor
}

export type SecretPromptCancelParams = {
  requestId: string
}

export type SecretPromptCancelResult = {
  descriptor: SecretPromptDescriptor
}

export type SecretPromptStreamFrame =
  | { type: 'snapshot'; prompts: SecretPromptDescriptor[] }
  | { type: 'end' }

export const DEFAULT_SECRET_PROMPT_TIMEOUT_MS = 5 * 60 * 1000
export const MAX_SECRET_PROMPT_TIMEOUT_MS = 30 * 60 * 1000
export const MAX_SETTLED_PROMPTS_PER_SESSION = 20

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Parse `.env`-style `KEY=VALUE` text into a key/value map, ignoring comments and blank lines. */
export function parseEnvPaste(raw: string): Record<string, string> {
  const result: Record<string, string> = {}
  const lines = raw.split(/\r?\n/)

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trimStart() : trimmed
    const eqIndex = withoutExport.indexOf('=')
    if (eqIndex <= 0) {
      continue
    }
    const key = withoutExport.slice(0, eqIndex).trim()
    if (!ENV_KEY_PATTERN.test(key)) {
      continue
    }
    let value = withoutExport.slice(eqIndex + 1).trim()
    if (value.length >= 2) {
      const first = value[0]
      const last = value.at(-1)
      if (first === '"' && last === '"') {
        value = value
          .slice(1, -1)
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\')
      } else if (first === "'" && last === "'") {
        value = value.slice(1, -1)
      }
    }
    result[key] = value
  }

  return result
}
