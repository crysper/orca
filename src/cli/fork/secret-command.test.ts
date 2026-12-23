import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseEnvPaste } from '../../shared/fork/secret-prompt'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import {
  FORK_SECRET_HANDLERS,
  parseFieldFlags,
  parseFieldSpec,
  pipeSecretsToCommand,
  resolveSecretChatSessionId,
  upsertDotEnvContent,
  writeSecretsToEnvFile,
  writeSecretsToFile
} from './secret-command'

describe('secret-command helpers', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true })
    }
    vi.restoreAllMocks()
  })

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'orca-secret-cmd-'))
    tempDirs.push(dir)
    return dir
  }

  it('parses --field specifications with defaults and explicit kinds', () => {
    expect(parseFieldSpec('OPENAI_API_KEY')).toEqual({
      key: 'OPENAI_API_KEY',
      label: 'OPENAI_API_KEY',
      kind: 'secret',
      required: true
    })
    expect(parseFieldSpec('OPENAI_API_KEY:OpenAI API key:secret')).toEqual({
      key: 'OPENAI_API_KEY',
      label: 'OpenAI API key',
      kind: 'secret',
      required: true
    })
    expect(parseFieldSpec('ORG_ID:Organization ID:text')).toEqual({
      key: 'ORG_ID',
      label: 'Organization ID',
      kind: 'text',
      required: true
    })
    expect(parseFieldSpec('PRIVATE_KEY:SSH Private Key:multiline')).toEqual({
      key: 'PRIVATE_KEY',
      label: 'SSH Private Key',
      kind: 'multiline',
      required: true
    })

    const repeated = parseFieldFlags(
      ['A:First:secret', 'B:Second:text'].join(REPEATED_FLAG_SEPARATOR)
    )
    expect(repeated.map((f) => [f.key, f.kind])).toEqual([
      ['A', 'secret'],
      ['B', 'text']
    ])

    expect(() => parseFieldSpec('bad-key:Label:secret')).toThrow()
    expect(() => parseFieldSpec('GOOD_KEY:Label:invalid')).toThrow()
  })

  it('parses --env-paste content ignoring comments, blanks, and stripping optional quotes', () => {
    const parsed = parseEnvPaste(`
      # Database config
      DB_HOST=localhost
      export API_KEY="sk-quoted-value"
      SINGLE='hello world'
      EMPTY_VAL=""
      # trailing comment
      NOT_A_PAIR
    `)

    expect(parsed).toEqual({
      DB_HOST: 'localhost',
      API_KEY: 'sk-quoted-value',
      SINGLE: 'hello world',
      EMPTY_VAL: ''
    })
  })

  it('upserts .env files preserving comments and unrelated keys, quoting special chars, and setting 0600', async () => {
    const dir = await makeTempDir()
    const envPath = join(dir, '.env')
    await writeFile(
      envPath,
      ['# App settings', 'KEEP_ME=unchanged', 'OPENAI_API_KEY=old-key', ''].join('\n'),
      'utf8'
    )

    const keys = await writeSecretsToEnvFile(envPath, {
      OPENAI_API_KEY: 'sk-new-secret-999',
      DB_PASSWORD: 'p@ss with spaces #hash'
    })

    expect(keys).toEqual(['OPENAI_API_KEY', 'DB_PASSWORD'])
    const content = await readFile(envPath, 'utf8')
    expect(content).toBe(
      [
        '# App settings',
        'KEEP_ME=unchanged',
        'OPENAI_API_KEY=sk-new-secret-999',
        'DB_PASSWORD="p@ss with spaces #hash"',
        ''
      ].join('\n')
    )

    if (process.platform !== 'win32') {
      const mode = (await stat(envPath)).mode & 0o777
      expect(mode).toBe(0o600)
    }
  })

  it('writes single-field raw secret to file with mode 0600', async () => {
    const dir = await makeTempDir()
    const filePath = join(dir, 'token.txt')
    await writeSecretsToFile(filePath, { GH_TOKEN: 'ghp_raw_secret_value' }, 'GH_TOKEN')

    expect(await readFile(filePath, 'utf8')).toBe('ghp_raw_secret_value')
    if (process.platform !== 'win32') {
      const mode = (await stat(filePath)).mode & 0o777
      expect(mode).toBe(0o600)
    }
  })

  it('pipes secret into a real child command via --stdin-to without printing the secret', async () => {
    const dir = await makeTempDir()
    const outPath = join(dir, 'piped-count.txt')
    const secret = 'super-secret-stdin-payload'
    const cmd =
      process.platform === 'win32'
        ? `node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>require('fs').writeFileSync(${JSON.stringify(outPath)}, String(d.trim().length)))"`
        : `wc -c > ${JSON.stringify(outPath)}`

    const exitCode = await pipeSecretsToCommand(cmd, { TOKEN: secret }, 'TOKEN', dir)
    expect(exitCode).toBe(0)

    const countText = (await readFile(outPath, 'utf8')).trim()
    // `pipeSecretsToCommand` appends a trailing newline for single-field raw values.
    const expectedLength = process.platform === 'win32' ? secret.length : secret.length + 1
    expect(Number(countText)).toBe(expectedLength)
  })

  it('resolves chat session id from --chat or caller env variables', () => {
    expect(resolveSecretChatSessionId('explicit-chat', {})).toBe('explicit-chat')
    expect(resolveSecretChatSessionId(undefined, { ORCA_SESSION_ID: 'env-session' })).toBe(
      'env-session'
    )
    expect(resolveSecretChatSessionId(undefined, { ORCA_AGENT_SESSION_ID: 'agent-session' })).toBe(
      'agent-session'
    )
    expect(resolveSecretChatSessionId(undefined, { ORCA_TERMINAL_HANDLE: 'term-1' })).toBe('term-1')
    expect(() => resolveSecretChatSessionId(undefined, {})).toThrow()
  })

  it('handler writes secrets to .env and never prints secret values to stdout', async () => {
    const dir = await makeTempDir()
    const secretValue = 'sk-never-print-me-777'
    const stdoutChunks: string[] = []
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk))
      return true
    })

    const mockClient = {
      call: vi.fn(async () => ({
        result: {
          requestId: 'req-1',
          values: { OPENAI_API_KEY: secretValue }
        }
      }))
    }

    const flags = new Map<string, string | boolean>([
      ['title', 'OpenAI key'],
      ['field', 'OPENAI_API_KEY:OpenAI API key:secret'],
      ['to-env', '.env'],
      ['chat', 'session-xyz']
    ])

    await FORK_SECRET_HANDLERS['secret ask']({
      flags,
      client: mockClient as never,
      cwd: dir,
      json: false
    })

    const output = stdoutChunks.join('')
    expect(output).toBe('OK: wrote OPENAI_API_KEY to .env\n')
    expect(output).not.toContain(secretValue)
    expect(await readFile(join(dir, '.env'), 'utf8')).toContain(`OPENAI_API_KEY=${secretValue}`)
  })

  it('preserves upsert behavior on empty .env content', () => {
    expect(upsertDotEnvContent('', { FOO: 'bar' })).toBe('FOO=bar\n')
  })
})
