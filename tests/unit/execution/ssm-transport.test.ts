/**
 * Session Manager transport: the output parser, AWS CLI arguments, error messages, and whole runs through a fake
 * `aws` that prints the session banner and hands the typed line to a real `sh` (a pipe, not a terminal, so `stty`
 * fails quietly). The suite at the end runs against a real instance when TINKERBOX_TEST_SSM_TARGET is set (instance
 * id or Name tag), with TINKERBOX_TEST_SSM_PROFILE, _REGION, _DOCUMENT, _VAULT=1, _PATH, _PHP and _RUN_AS.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { SshConnection } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { runCode, testConnection } from '../../../src/main/execution'
import {
  HostNotFoundError,
  SsmSessionOutput,
  awsCommand,
  awsFailure,
  closeNames,
  createSsmTransport,
  resolveInstance,
  ssmBootstrap,
  startSessionArgs
} from '../../../src/main/execution/ssmTransport'
import { registerTransport, transportFor } from '../../../src/main/execution/transport'
import { ssmTransport } from '../../../src/main/execution/ssmTransport'
import type { TransportRequest } from '../../../src/main/execution/transport'
import { cleanupTempDirs, fakeContext, makeTempDir, repoRoot, runOptions, runRequest } from './helpers'

afterAll(cleanupTempDirs)

function ssmConnection(extra: Partial<SshConnection> = {}): SshConnection {
  return { id: 'ssm-test', name: 'staging', type: 'ssh', host: 'i-0123456789abcdef0', path: '', createdAt: 0, aws: {}, ...extra }
}

const MARKER = 'tbxtest'

function parse(chunks: string[]): { output: SsmSessionOutput; streamed: string; ready: number } {
  let streamed = ''
  let ready = 0
  const output = new SsmSessionOutput(
    MARKER,
    () => ready++,
    (chunk) => (streamed += chunk)
  )
  for (const chunk of chunks) output.push(chunk)
  return { output, streamed, ready }
}

describe('SsmSessionOutput', () => {
  const session = [
    '\nStarting session with SessionId: jim-0abc\nThis session is encrypted using AWS KMS.\n',
    "$ exec sh -c '...' tinkerbox '12' '' 'tbxtest' '' 'php'\r\n",
    'tbxtest_READY 4242\n',
    'hello\nworld',
    '\ntbxtest_END 3\n',
    'PHP Warning: x\n',
    'tbxtest_DONE\n',
    '\nExiting session with sessionId: jim-0abc.\n'
  ]

  it('splits the session into banner, stdout, exit code and stderr', () => {
    const { output, streamed, ready } = parse(session)
    expect(ready).toBe(1)
    expect(output.state).toBe('done')
    expect(output.pid).toBe(4242)
    expect(output.sessionId).toBe('jim-0abc')
    expect(streamed).toBe('hello\nworld')
    expect(output.stdout).toBe('hello\nworld')
    expect(output.exitCode).toBe(3)
    expect(output.stderr).toBe('PHP Warning: x\n')
  })

  it('gives the same result when the output arrives one character at a time', () => {
    const { output, streamed } = parse(session.join('').split(''))
    expect(streamed).toBe('hello\nworld')
    expect([output.exitCode, output.stderr, output.state]).toEqual([3, 'PHP Warning: x\n', 'done'])
  })

  it('keeps a trailing newline that PHP printed and handles empty output', () => {
    expect(parse(['tbxtest_READY 1\n', 'line\n', '\ntbxtest_END 0\n', 'tbxtest_DONE\n']).output.stdout).toBe('line\n')
    const empty = parse(['tbxtest_READY 1\n\ntbxtest_END 0\ntbxtest_DONE\n'])
    expect([empty.output.stdout, empty.output.exitCode, empty.output.state]).toEqual(['', 0, 'done'])
  })

  it('does not end on markers with another nonce or on the echoed command', () => {
    const { output } = parse(['echo tbxtest READY\n', 'tbxtest_READY 1\n', 'tbxother_END 0\n', 'more', '\ntbxtest_END 0\ntbxtest_DONE\n'])
    expect(output.stdout).toBe('tbxother_END 0\nmore')
  })

  it('reports a wrapper that stopped before PHP', () => {
    const { output, ready } = parse(['sh: 1: cd: can\'t cd to /nope\n', 'tbxtest_FAIL 97\n'])
    expect(ready).toBe(0)
    expect([output.state, output.failedCode]).toEqual(['preamble', 97])
  })
})

describe('AWS CLI arguments', () => {
  it('uses the profile and region, or aws-vault for the profile', () => {
    const conn = ssmConnection({ aws: { profile: 'work', region: 'us-east-1', document: 'Shell-AsDeployUser' } })
    expect(awsCommand(conn, '/usr/bin/aws', startSessionArgs(conn, 'i-1'))).toEqual({
      command: '/usr/bin/aws',
      args: ['ssm', 'start-session', '--target', 'i-1', '--document-name', 'Shell-AsDeployUser', '--profile', 'work', '--region', 'us-east-1']
    })
    const vaulted = ssmConnection({ aws: { profile: 'work', vault: true } })
    expect(awsCommand(vaulted, '/usr/bin/aws', ['sts', 'get-caller-identity'], '/bin/aws-vault')).toEqual({
      command: '/bin/aws-vault',
      args: ['exec', 'work', '--', '/usr/bin/aws', 'sts', 'get-caller-identity']
    })
    expect(() => awsCommand(vaulted, '/usr/bin/aws', [], null)).toThrow(/aws-vault was not found/)
  })

  it('quotes every word of the typed line for the session shell', () => {
    const line = ssmBootstrap(ssmConnection({ path: "/srv/it's", runAs: 'www-data', phpBinary: '/usr/bin/php8.4' }), 1234, 'tbxabc', ['-d', 'x=1'])
    expect(line.endsWith("tinkerbox '1234' '/srv/it'\\''s' 'tbxabc' 'www-data' '/usr/bin/php8.4' '-d' 'x=1'\n")).toBe(true)
    expect(line.startsWith("exec sh -c '")).toBe(true)
    expect(line).not.toContain('tbxabc_')
  })
})

describe('closeNames', () => {
  it('finds Name tags that contain the text, or that it contains, ignoring case', () => {
    expect(closeNames('staging', ['ProdWeb01', 'StagingWeb01', 'ProdWorker01', 'staging-old'])).toEqual(['staging-old', 'StagingWeb01'])
    expect(closeNames('prodweb01-blue', ['ProdWeb01', 'ProdWorker01'])).toEqual(['ProdWeb01'])
    expect(closeNames('nothing', ['ProdWeb01'])).toEqual([])
    expect(closeNames('web', ['web-1', 'web-2', 'web-3', 'web-4', 'web-5', 'web-6', 'web-1'])).toHaveLength(5)
  })
})

describe('awsFailure', () => {
  const conn = ssmConnection({ host: 'StagingWeb01', aws: { profile: 'work' } })
  it('explains the usual AWS errors', () => {
    expect(awsFailure(conn, 'SessionManagerPlugin is not found. Please refer to SessionManager Documentation')).toMatch(/Session Manager plugin/)
    expect(awsFailure(conn, 'An error occurred (TargetNotConnected) when calling the StartSession operation')).toMatch(/not connected to Session Manager/)
    expect(awsFailure(conn, 'An error occurred (ExpiredTokenException)')).toMatch(/No valid AWS credentials for the profile work/)
    expect(awsFailure(conn, 'An error occurred (AccessDeniedException) when calling the StartSession operation: denied')).toMatch(/AWS refused/)
    expect(awsFailure(conn, 'PHP Fatal error')).toBeNull()
  })
})

/** A fake `aws`: records its arguments, answers describe-instances, and runs a session with a real `sh`. */
function fakeAws(dir: string): string {
  const path = join(dir, 'aws')
  writeFileSync(
    path,
    `#!/bin/sh
echo "$*" >> "${dir}/calls"
case "$*" in
  *Tags*) printf '%s\\n' "$FAKE_NAMES"; exit 0 ;;
esac
case "$1 $2" in
  "ec2 describe-instances") printf '%s\\n' "$FAKE_INSTANCES"; exit 0 ;;
  "ssm terminate-session") exit 0 ;;
esac
if [ -n "$FAKE_SESSION_ERROR" ]; then echo "$FAKE_SESSION_ERROR" >&2; exit 254; fi
printf '\\nStarting session with SessionId: fake-%s\\nThis session is encrypted using AWS KMS.\\n' "$$"
exec sh
`
  )
  chmodSync(path, 0o755)
  return path
}

/** A fake PHP: echoes the script, writes to stderr and exits with FAKE_EXIT; FAKE_SLEEP keeps it running. */
function fakePhp(dir: string): string {
  const path = join(dir, 'php')
  writeFileSync(
    path,
    `#!/bin/sh
cat
echo "warning from php" >&2
if [ -n "$FAKE_SLEEP" ]; then echo $$ > "${dir}/php.pid"; sleep "$FAKE_SLEEP"; fi
exit \${FAKE_EXIT:-0}
`
  )
  chmodSync(path, 0o755)
  return path
}

function request(conn: SshConnection, script: string, overrides: Partial<TransportRequest> = {}): TransportRequest {
  return {
    script,
    connection: conn,
    settings: DEFAULT_SETTINGS,
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    onStdout: () => {},
    onStderr: () => {},
    ...overrides
  }
}

describe.skipIf(process.platform === 'win32')('ssm transport with a fake AWS CLI', () => {
  const dir = makeTempDir('tw-ssm-')
  const aws = fakeAws(dir)
  const php = fakePhp(dir)
  const transport = createSsmTransport({ findCli: () => aws, findVault: () => null })
  const withEnv = async <T>(env: Record<string, string>, run: () => Promise<T>): Promise<T> => {
    const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
    Object.assign(process.env, env)
    try {
      return await run()
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }

  it('is the transport for SSH connections with aws settings only', () => {
    expect(transportFor(ssmConnection()).id).toBe('ssm')
    expect(transportFor({ ...ssmConnection(), aws: undefined }).id).toBe('ssh')
  })

  it('sends the script byte for byte and separates stdout, stderr and the exit code', async () => {
    let script = ''
    while (script.length < 700_000) script += `<?php echo "é ✓ \t\r\n\x03\x04\x1a";\n${Math.random()}\n`
    let streamed = ''
    let stderr = ''
    const result = await withEnv({ FAKE_EXIT: '3' }, () =>
      transport.run(
        request(ssmConnection({ path: dir, phpBinary: php }), script, { onStdout: (chunk) => (streamed += chunk), onStderr: (chunk) => (stderr += chunk) })
      )
    )
    expect(result.stdout.length).toBe(script.length)
    expect(result.stdout === script).toBe(true)
    expect(streamed === script).toBe(true)
    expect(result.exitCode).toBe(3)
    expect(stderr).toBe('warning from php\n')
    expect(result.stderr).toBe('warning from php\n')
  })

  it('reports a missing project directory and a missing PHP binary', async () => {
    await expect(transport.run(request(ssmConnection({ path: '/does/not/exist', phpBinary: php }), '<?php'))).rejects.toThrow(
      'Project directory not found on i-0123456789abcdef0: /does/not/exist'
    )
    await expect(transport.run(request(ssmConnection({ phpBinary: 'php-not-installed-here' }), '<?php'))).rejects.toThrow(
      /PHP binary "php-not-installed-here" not found/
    )
  })

  it('explains an AWS error from before the session started', async () => {
    await withEnv({ FAKE_SESSION_ERROR: 'An error occurred (TargetNotConnected) when calling the StartSession operation' }, async () => {
      await expect(transport.run(request(ssmConnection({ phpBinary: php }), '<?php'))).rejects.toThrow(/not connected to Session Manager/)
    })
  })

  it('looks up a Name tag once and refuses an ambiguous one', async () => {
    const conn = ssmConnection({ host: 'StagingWeb01', aws: { profile: 'work', region: 'us-east-1' } })
    await withEnv({ FAKE_INSTANCES: 'i-0aaaaaaaaaaaaaaaa' }, async () => {
      expect(await resolveInstance(conn, aws, null, process.env)).toBe('i-0aaaaaaaaaaaaaaaa')
      expect(await resolveInstance(conn, aws, null, process.env)).toBe('i-0aaaaaaaaaaaaaaaa')
    })
    const lookups = readFileSync(join(dir, 'calls'), 'utf8').split('\n').filter((line) => line.includes('tag:Name,Values=StagingWeb01'))
    expect(lookups).toHaveLength(1)
    expect(lookups[0]).toContain('--profile work --region us-east-1')
    await withEnv({ FAKE_INSTANCES: 'i-0aaaaaaaaaaaaaaaa\ti-0bbbbbbbbbbbbbbbb' }, async () => {
      await expect(resolveInstance({ ...conn, host: 'Web' }, aws, null, process.env)).rejects.toThrow(/More than one running instance/)
    })
    await withEnv({ FAKE_INSTANCES: '', FAKE_NAMES: 'ProdWeb01\tProdWorker01' }, async () => {
      await expect(resolveInstance({ ...conn, host: 'Gone' }, aws, null, process.env)).rejects.toThrow(
        'No running EC2 instance has the Name tag Gone. Use its instance id (i-…) or check the region.'
      )
    })
    await withEnv({ FAKE_INSTANCES: '', FAKE_NAMES: 'ProdWeb01\tStagingWeb01\nWeb server staging' }, async () => {
      const miss = await resolveInstance({ ...conn, host: 'staging' }, aws, null, process.env).catch((err: unknown) => err)
      expect(miss).toBeInstanceOf(HostNotFoundError)
      expect((miss as HostNotFoundError).message).toBe('No running EC2 instance has the Name tag staging. Did you mean StagingWeb01 or Web server staging?')
      expect((miss as HostNotFoundError).hostSuggestions).toEqual(['StagingWeb01', 'Web server staging'])
    })
  })

  it('passes the suggestions to the connection test, for the form to offer', async () => {
    registerTransport(transport)
    try {
      const conn = ssmConnection({ id: 'ssm-miss', host: 'staging', aws: { region: 'eu-west-2' } })
      const ctx = fakeContext({ resourcesPath: repoRoot, connections: { [conn.id]: conn } })
      const result = await withEnv({ FAKE_INSTANCES: '', FAKE_NAMES: 'StagingWeb01' }, () => testConnection(ctx, conn))
      expect(result.ok).toBe(false)
      expect(result.hostSuggestions).toEqual(['StagingWeb01'])
      const none = await withEnv({ FAKE_INSTANCES: '', FAKE_NAMES: 'ProdWeb01' }, () => testConnection(ctx, { ...conn, host: 'other' }))
      expect(none.hostSuggestions).toBeUndefined()
    } finally {
      registerTransport(ssmTransport)
    }
  })

  it('ends the session and PHP when a run times out', async () => {
    const result = await withEnv({ FAKE_SLEEP: '30' }, () => transport.run(request(ssmConnection({ phpBinary: php }), '<?php', { timeoutMs: 1500 })))
    expect(result.timedOut).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 3000))
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toMatch(/ssm terminate-session --session-id fake-\d+/)
    const pid = Number(readFileSync(join(dir, 'php.pid'), 'utf8'))
    expect(existsSync(`/proc/${pid}`) && process.platform === 'linux').toBe(false)
  })
})

const realTarget = process.env.TINKERBOX_TEST_SSM_TARGET ?? ''

describe.skipIf(!realTarget)('ssm transport against a real instance', () => {
  const conn = ssmConnection({
    host: realTarget,
    path: process.env.TINKERBOX_TEST_SSM_PATH ?? '',
    ...(process.env.TINKERBOX_TEST_SSM_PHP ? { phpBinary: process.env.TINKERBOX_TEST_SSM_PHP } : {}),
    ...(process.env.TINKERBOX_TEST_SSM_RUN_AS ? { runAs: process.env.TINKERBOX_TEST_SSM_RUN_AS } : {}),
    aws: {
      profile: process.env.TINKERBOX_TEST_SSM_PROFILE || undefined,
      region: process.env.TINKERBOX_TEST_SSM_REGION || undefined,
      document: process.env.TINKERBOX_TEST_SSM_DOCUMENT || undefined,
      vault: process.env.TINKERBOX_TEST_SSM_VAULT === '1'
    }
  })
  const ctx = fakeContext({ resourcesPath: repoRoot, connections: { [conn.id]: conn } })

  it('detects the project and runs code', { timeout: 120_000 }, async () => {
    const test = await testConnection(ctx, conn)
    expect(test.ok, test.message).toBe(true)
    // getcwd() resolves symlinks (a deploy's `current`), so the path is compared through realpath().
    const code = `posix_getpwuid(posix_geteuid())["name"] . " " . (getcwd() === realpath(${JSON.stringify(conn.path || '.')}) ? "same" : getcwd())`
    const result = await runCode(ctx, runRequest(code, { connectionId: conn.id }), () => {})
    expect(result.error).toBeUndefined()
    expect(result.returnValue).toMatchObject({ t: 'string' })
    const [user, cwd] = String((result.returnValue as { v: string }).v).split(' ')
    if (conn.runAs) expect(user).toBe(conn.runAs)
    expect(cwd).toBe('same')
  })

  it('stops PHP on the server when a run times out', { timeout: 180_000 }, async () => {
    const result = await runCode(ctx, runRequest('sleep(120);', { connectionId: conn.id, options: runOptions({ timeoutMs: 8000 }) }), () => {})
    expect(result.timedOut).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 5000))
    // Only this run's PHP may still be there (sudo, and its monitor process with use_pty, are not counted).
    const ps = await runCode(ctx, runRequest('shell_exec("ps -eo args")', { connectionId: conn.id }), () => {})
    const php = String((ps.returnValue as { v: string }).v)
      .split('\n')
      .filter((line) => line.includes('xdebug.mode=off') && !/^(sh -c|sudo )/.test(line))
    expect(php, php.join('\n')).toHaveLength(1)
  })
})
