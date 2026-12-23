import { resolve } from 'node:path'
import {
  DEFAULT_SECRET_PROMPT_TIMEOUT_MS,
  MAX_SECRET_PROMPT_TIMEOUT_MS,
  type SecretFieldKind,
  type SecretFieldSpec,
  type SecretPromptAskResult
} from '../../shared/fork/secret-prompt'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandSpec } from '../discovery/command-spec'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  buildTargetSummary,
  pipeSecretsToCommand,
  writeSecretsToEnvFile,
  writeSecretsToFile,
  type SecretDeliveryTarget
} from './secret-delivery'

export {
  buildTargetSummary,
  formatDotEnvValue,
  pipeSecretsToCommand,
  serializeRawSecrets,
  upsertDotEnvContent,
  writeSecretsToEnvFile,
  writeSecretsToFile,
  type SecretDeliveryTarget
} from './secret-delivery'

const FIELD_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const VALID_FIELD_KINDS = new Set<SecretFieldKind>(['secret', 'text', 'multiline'])
const CLIENT_TIMEOUT_GRACE_MS = 10_000

export const FORK_SECRET_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['secret', 'ask'],
    summary: 'Prompt the user inline in main chat for secrets without leaking them to chat logs.',
    usage:
      "orca secret ask --title '<title>' [--description '<text>'] [--field 'KEY:Label[:secret|text|multiline]']... [--env-paste] (--to-env <path> | --to-file <path> | --stdin-to '<cmd>') [--chat <sessionId>] [--timeout-ms <ms>]",
    allowedFlags: [
      'title',
      'description',
      'field',
      'env-paste',
      'to-env',
      'to-file',
      'stdin-to',
      'chat',
      'timeout-ms'
    ],
    repeatableFlags: ['field'],
    booleanFlags: ['env-paste'],
    valueFlags: [
      'title',
      'description',
      'field',
      'to-env',
      'to-file',
      'stdin-to',
      'chat',
      'timeout-ms'
    ],
    examples: [
      "orca secret ask --title 'OpenAI credentials' --field 'OPENAI_API_KEY:OpenAI API key:secret' --to-env .env",
      "orca secret ask --title 'Paste .env secrets' --env-paste --to-env .env.local",
      "orca secret ask --title 'GitHub token' --field 'GH_TOKEN:Token:secret' --stdin-to 'gh auth login --with-token'"
    ]
  }
]

/** Parse `KEY[:Label[:secret|text|multiline]]` into a SecretFieldSpec. */
export function parseFieldSpec(raw: string): SecretFieldSpec {
  const parts = raw.split(':')
  const key = parts[0]?.trim() ?? ''
  if (!key || !FIELD_KEY_PATTERN.test(key)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --field key "${raw}". Expected KEY[:Label[:secret|text|multiline]] with a valid identifier key.`
    )
  }

  let kind: SecretFieldKind = 'secret'
  let label = key

  if (parts.length === 2) {
    label = parts[1].trim() || key
  } else if (parts.length >= 3) {
    const maybeKind = (parts.at(-1) ?? '').trim()
    if (!VALID_FIELD_KINDS.has(maybeKind as SecretFieldKind)) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Invalid --field kind "${maybeKind}". Expected secret, text, or multiline.`
      )
    }
    kind = maybeKind as SecretFieldKind
    label = parts.slice(1, -1).join(':').trim() || key
  }

  return { key, label, kind, required: true }
}

export function parseFieldFlags(rawFlag: string | boolean | undefined): SecretFieldSpec[] {
  if (rawFlag === undefined || rawFlag === false) {
    return []
  }
  if (rawFlag === true) {
    throw new RuntimeClientError('invalid_argument', 'Missing value for --field')
  }
  return rawFlag
    .split(REPEATED_FLAG_SEPARATOR)
    .filter((entry) => entry.length > 0)
    .map(parseFieldSpec)
}

export function resolveSecretChatSessionId(
  explicitChat: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env
): string {
  const candidates = [
    explicitChat,
    env.ORCA_SESSION_ID,
    readInjectedAgentSessionId(env),
    env.ORCA_TERMINAL_HANDLE
  ]
  for (const candidate of candidates) {
    const trimmed = candidate?.trim()
    if (trimmed) {
      return trimmed
    }
  }
  throw new RuntimeClientError(
    'invalid_argument',
    'Could not determine target chat session. Pass --chat <sessionId> or run inside an Orca chat session.'
  )
}

function resolveDeliveryTarget(
  flags: Map<string, string | boolean>,
  cwd: string
): SecretDeliveryTarget {
  const toEnv = getOptionalStringFlag(flags, 'to-env')
  const toFile = getOptionalStringFlag(flags, 'to-file')
  const stdinTo = getOptionalStringFlag(flags, 'stdin-to')

  const chosen = [
    toEnv ? ({ kind: 'env', path: resolve(cwd, toEnv) } as const) : null,
    toFile ? ({ kind: 'file', path: resolve(cwd, toFile) } as const) : null,
    stdinTo ? ({ kind: 'stdin', command: stdinTo } as const) : null
  ].filter((entry): entry is SecretDeliveryTarget => entry !== null)

  if (chosen.length !== 1) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Specify exactly one delivery target: --to-env <path>, --to-file <path>, or --stdin-to <cmd>.'
    )
  }
  return chosen[0]
}

function parseTimeoutMs(flags: Map<string, string | boolean>): number {
  const raw = getOptionalStringFlag(flags, 'timeout-ms')
  if (raw === undefined) {
    return DEFAULT_SECRET_PROMPT_TIMEOUT_MS
  }
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_SECRET_PROMPT_TIMEOUT_MS) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--timeout-ms must be an integer between 1 and ${MAX_SECRET_PROMPT_TIMEOUT_MS}.`
    )
  }
  return parsed
}

export const FORK_SECRET_HANDLERS: Record<string, CommandHandler> = {
  'secret ask': async ({ flags, client, cwd, json }) => {
    const title = getRequiredStringFlag(flags, 'title')
    const description = getOptionalStringFlag(flags, 'description')
    const fields = parseFieldFlags(flags.get('field'))
    const envPaste = flags.get('env-paste') === true
    if (fields.length === 0 && !envPaste) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide at least one --field or pass --env-paste.'
      )
    }

    const target = resolveDeliveryTarget(flags, cwd)
    const sessionId = resolveSecretChatSessionId(getOptionalStringFlag(flags, 'chat'))
    const timeoutMs = parseTimeoutMs(flags)

    const { result } = await client.call<SecretPromptAskResult>(
      'fork.secret.ask',
      {
        sessionId,
        title,
        ...(description !== undefined ? { description } : {}),
        fields,
        ...(envPaste ? { envPaste: true } : {}),
        targetSummary: buildTargetSummary(target),
        timeoutMs
      },
      { timeoutMs: timeoutMs + CLIENT_TIMEOUT_GRACE_MS }
    )

    const singleFieldKey = fields.length === 1 ? fields[0].key : undefined

    if (target.kind === 'env') {
      const keys = await writeSecretsToEnvFile(target.path, result.values)
      const displayPath = getOptionalStringFlag(flags, 'to-env') ?? target.path
      if (json) {
        process.stdout.write(
          `${JSON.stringify({ ok: true, target: 'env', path: displayPath, keys })}\n`
        )
      } else {
        process.stdout.write(`OK: wrote ${keys.join(', ')} to ${displayPath}\n`)
      }
      return
    }

    if (target.kind === 'file') {
      await writeSecretsToFile(target.path, result.values, singleFieldKey)
      const displayPath = getOptionalStringFlag(flags, 'to-file') ?? target.path
      if (json) {
        process.stdout.write(
          `${JSON.stringify({ ok: true, target: 'file', path: displayPath, keys: Object.keys(result.values) })}\n`
        )
      } else {
        process.stdout.write(`OK: wrote secret to ${displayPath}\n`)
      }
      return
    }

    const exitCode = await pipeSecretsToCommand(target.command, result.values, singleFieldKey, cwd)
    if (exitCode !== 0) {
      process.exitCode = exitCode
    }
  }
}
