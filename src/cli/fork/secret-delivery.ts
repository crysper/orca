import { spawn } from 'node:child_process'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

export type SecretDeliveryTarget =
  | { kind: 'env'; path: string }
  | { kind: 'file'; path: string }
  | { kind: 'stdin'; command: string }

export function formatDotEnvValue(value: string): string {
  if (value === '') {
    return '""'
  }
  const needsQuotes = /[\s#"'`$\\]/.test(value) || value.includes('\n') || value.includes('\r')
  if (!needsQuotes) {
    return value
  }
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
  return `"${escaped}"`
}

/** Upsert KEY=VALUE entries into `.env` text while preserving comments and unrelated keys. */
export function upsertDotEnvContent(
  existingContent: string,
  entries: Record<string, string>
): string {
  const remaining = new Map<string, string>(Object.entries(entries))
  const lines = existingContent.length > 0 ? existingContent.split(/\r?\n/) : []
  if (lines.length > 0 && lines.at(-1) === '') {
    lines.pop()
  }

  const updatedLines = lines.map((line) => {
    const match = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=.*)$/.exec(line)
    if (!match) {
      return line
    }
    const [, prefix, key] = match
    if (!remaining.has(key)) {
      return line
    }
    const nextValue = remaining.get(key)!
    remaining.delete(key)
    return `${prefix}${key}=${formatDotEnvValue(nextValue)}`
  })

  for (const [key, value] of remaining.entries()) {
    updatedLines.push(`${key}=${formatDotEnvValue(value)}`)
  }

  return updatedLines.length > 0 ? `${updatedLines.join('\n')}\n` : ''
}

export async function writeSecretsToEnvFile(
  filePath: string,
  values: Record<string, string>
): Promise<string[]> {
  let existing = ''
  try {
    existing = await readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
  await mkdir(dirname(filePath), { recursive: true })
  const nextContent = upsertDotEnvContent(existing, values)
  await writeFile(filePath, nextContent, { encoding: 'utf8', mode: 0o600 })
  if (process.platform !== 'win32') {
    await chmod(filePath, 0o600)
  }
  return Object.keys(values)
}

export function serializeRawSecrets(
  values: Record<string, string>,
  singleFieldKey?: string
): string {
  const entries = Object.entries(values)
  if (singleFieldKey && singleFieldKey in values && entries.length === 1) {
    return values[singleFieldKey]
  }
  if (entries.length === 1) {
    return entries[0][1]
  }
  return `${entries.map(([key, value]) => `${key}=${formatDotEnvValue(value)}`).join('\n')}\n`
}

export async function writeSecretsToFile(
  filePath: string,
  values: Record<string, string>,
  singleFieldKey?: string
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const content = serializeRawSecrets(values, singleFieldKey)
  await writeFile(filePath, content, { encoding: 'utf8', mode: 0o600 })
  if (process.platform !== 'win32') {
    await chmod(filePath, 0o600)
  }
}

export function pipeSecretsToCommand(
  command: string,
  values: Record<string, string>,
  singleFieldKey?: string,
  cwd?: string
): Promise<number> {
  return new Promise((resolveExit, reject) => {
    const shell = process.platform === 'win32' ? 'cmd' : 'sh'
    const shellArgs = process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-c', command]
    const child = spawn(shell, shellArgs, {
      cwd,
      stdio: ['pipe', 'inherit', 'inherit']
    })

    child.on('error', reject)
    child.on('close', (code, signal) => {
      if (typeof code === 'number') {
        resolveExit(code)
      } else {
        resolveExit(signal ? 1 : 0)
      }
    })

    const raw = serializeRawSecrets(values, singleFieldKey)
    const payload = raw.endsWith('\n') ? raw : `${raw}\n`
    child.stdin.on('error', () => {
      // Child may exit before consuming all of stdin; report its exit status instead.
    })
    child.stdin.end(payload, 'utf8')
  })
}

export function buildTargetSummary(target: SecretDeliveryTarget): string {
  switch (target.kind) {
    case 'env':
      return `Writes to ${basename(target.path)} · never logged to chat`
    case 'file':
      return `Writes to ${basename(target.path)} · never logged to chat`
    case 'stdin':
      return 'Pipes to stdin · never logged to chat'
  }
}
