/**
 * AWS Session Manager transport, for SSH connections with `aws` set: `aws ssm start-session --target <instance>`
 * opens a shell on the server through the SSM agent, so the server needs no open port and no SSH key. Credentials
 * come from the AWS CLI (a profile) or from `aws-vault exec <profile>`. Nothing is copied to the server.
 *
 * A Session Manager shell runs on a pseudo-terminal, not a pipe: what is typed is echoed, line endings come back as
 * CRLF, stderr is merged into stdout and there is no end of input. So the transport types one line that replaces
 * the shell with a small `sh` wrapper (SSM_WRAPPER). The wrapper switches the terminal to raw mode (no echo, no line
 * editing, no CRLF), prints a ready line and then reads exactly the script's byte count into PHP. PHP's stderr goes
 * to a temporary file that is printed after PHP's exit code, between marker lines that carry a nonce, so output
 * that happens to look like a marker cannot end the run early. The marker never appears whole in the typed line,
 * so the echo cannot be mistaken for it either.
 *
 * Stopping a run ends the session (`aws ssm terminate-session`): the server hangs up the terminal and the shell's
 * process group, PHP included, gets SIGHUP.
 */
import { randomBytes } from 'node:crypto'
import { delimiter, dirname } from 'node:path'
import type { Connection, SshConnection } from '@shared/types'
import { findExecutable } from '../env/which'
import { phpFlags } from './argv'
import { DEFAULT_MAX_OUTPUT_BYTES, runCapture, spawnStreaming, summarizeOutput } from './process'
import { shellQuote } from './sshTransport'
import type { Transport, TransportRequest, TransportResult } from './transport'

/** Exit code of the wrapper when the project directory does not exist on the server. */
const NO_PROJECT_DIR = 97

/**
 * `sh -c` script, arguments: byte count, project directory ('' => stay in the login directory), marker, user to
 * run PHP as ('' => the session's user), then the PHP command. Prints `<marker>_READY <pid>`, PHP's stdout,
 * `\n<marker>_END <exit code>`, PHP's stderr and `<marker>_DONE`.
 */
export const SSM_WRAPPER = [
  'n=$1; dir=$2; m=$3; user=$4; shift 4',
  'stty raw -echo 2>/dev/null',
  `if [ -n "$dir" ]; then cd "$dir" || { printf "%s_FAIL ${NO_PROJECT_DIR}\\n" "$m"; exit ${NO_PROJECT_DIR}; }; fi`,
  'err=$(mktemp 2>/dev/null) || err=/tmp/tinkerbox-$$.err',
  'if [ -n "$user" ]; then set -- sudo -n -u "$user" -- "$@"; fi',
  'printf "%s_READY %s\\n" "$m" "$$"',
  'head -c "$n" | "$@" 2>"$err"',
  'code=$?',
  'printf "\\n%s_END %s\\n" "$m" "$code"',
  'cat "$err"; rm -f "$err"',
  'printf "%s_DONE\\n" "$m"'
].join('; ')

/** The line typed into the session shell: replace it with the wrapper. */
export function ssmBootstrap(conn: SshConnection, bytes: number, marker: string, flags: string[]): string {
  const words = [String(bytes), conn.path, marker, conn.runAs ?? '', conn.phpBinary || 'php', ...flags]
  return `exec sh -c ${shellQuote(SSM_WRAPPER)} tinkerbox ${words.map(shellQuote).join(' ')}\n`
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Reads the session's output: the shell's banner and echo until the ready line, then PHP's stdout (passed on as it
 * arrives, minus a tail that could be the start of the end marker), then PHP's stderr until the done line.
 */
export class SsmSessionOutput {
  state: 'preamble' | 'body' | 'trailer' | 'done' = 'preamble'
  /** PID of the wrapper on the server (from the ready line). */
  pid: number | null = null
  /** Set when the wrapper stopped before PHP started (e.g. NO_PROJECT_DIR). */
  failedCode: number | null = null
  exitCode: number | null = null
  /** What the session printed before the ready line: banner, echo, errors. Kept for error messages. */
  preamble = ''
  stdout = ''
  stderr = ''
  private buffer = ''
  private readonly ready: RegExp
  private readonly fail: RegExp
  private readonly end: RegExp
  private readonly endStart: string
  private readonly doneLine: string

  constructor(
    marker: string,
    private readonly onReady: () => void,
    private readonly onStdout: (chunk: string) => void
  ) {
    const m = escapeRegExp(marker)
    this.ready = new RegExp(`${m}_READY (\\d+)\\r?\\n`)
    this.fail = new RegExp(`${m}_FAIL (\\d+)`)
    this.end = new RegExp(`\\n${m}_END (\\d+)\\n`)
    this.endStart = `\n${marker}_END `
    this.doneLine = `${marker}_DONE\n`
  }

  /** The session id AWS printed when the session started (null until then). */
  get sessionId(): string | null {
    return /Starting session with SessionId: (\S+)/.exec(this.preamble)?.[1] ?? null
  }

  push(chunk: string): void {
    if (this.state === 'done') return
    this.buffer += chunk
    if (this.state === 'preamble') {
      const ready = this.ready.exec(this.buffer)
      if (!ready) {
        const fail = this.fail.exec(this.buffer)
        if (fail) this.failedCode = Number(fail[1])
        this.buffer = this.buffer.slice(-65536)
        this.preamble = this.buffer
        return
      }
      this.preamble = this.buffer.slice(0, ready.index).slice(-65536)
      this.pid = Number(ready[1])
      this.buffer = this.buffer.slice(ready.index + ready[0].length)
      this.state = 'body'
      this.onReady()
    }
    if (this.state === 'body') {
      const end = this.end.exec(this.buffer)
      if (!end) {
        // Hold back what could be the beginning of the end marker (plus the exit code that follows it).
        const keep = this.endStart.length + 12
        if (this.buffer.length > keep) this.emit(this.buffer.slice(0, this.buffer.length - keep))
        this.buffer = this.buffer.slice(Math.max(0, this.buffer.length - keep))
        return
      }
      this.emit(this.buffer.slice(0, end.index))
      this.exitCode = Number(end[1])
      this.buffer = this.buffer.slice(end.index + end[0].length)
      this.state = 'trailer'
    }
    if (this.state === 'trailer') {
      const done = this.buffer.indexOf(this.doneLine)
      if (done === -1) return
      this.stderr = this.buffer.slice(0, done)
      this.buffer = ''
      this.state = 'done'
    }
  }

  private emit(text: string): void {
    if (!text) return
    this.stdout += text
    this.onStdout(text)
  }
}

// ---------------------------------------------------------------------------------------------
// AWS CLI
// ---------------------------------------------------------------------------------------------

const AWS_MISSING = 'The AWS CLI was not found. Install it (or set TINKERBOX_AWS to its path) and restart Tinkerbox.'
const VAULT_MISSING = 'aws-vault was not found. Install it (or set TINKERBOX_AWS_VAULT to its path), or switch aws-vault off for this server.'
const PLUGIN_MISSING = 'The Session Manager plugin for the AWS CLI is not installed. Install it from the AWS documentation and restart Tinkerbox.'

const EXTRA_DIRS = ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/snap/bin', '/home/linuxbrew/.linuxbrew/bin']
const PLUGIN_DIRS = [...EXTRA_DIRS, '/usr/local/sessionmanagerplugin/bin']

/** The AWS CLI: `TINKERBOX_AWS` when set, else `aws` on PATH or in the usual folders. */
export function findAwsCli(env: NodeJS.ProcessEnv = process.env): string | null {
  return findExecutable(env.TINKERBOX_AWS?.trim() || 'aws', EXTRA_DIRS)
}

/** aws-vault: `TINKERBOX_AWS_VAULT` when set, else `aws-vault` on PATH or in the usual folders. */
export function findAwsVault(env: NodeJS.ProcessEnv = process.env): string | null {
  return findExecutable(env.TINKERBOX_AWS_VAULT?.trim() || 'aws-vault', EXTRA_DIRS)
}

/**
 * Environment for AWS commands. An app started from the desktop often has a short PATH, and the AWS CLI looks up
 * `session-manager-plugin` on PATH, so the folders of both are added. aws-vault has no terminal to ask for an MFA
 * code in, so it is told to use a dialog unless the user chose a prompt.
 */
export function awsEnvironment(aws: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const plugin = findExecutable('session-manager-plugin', PLUGIN_DIRS)
  const dirs = [dirname(aws), ...(plugin ? [dirname(plugin)] : [])]
  const path = [env.PATH ?? '', ...dirs].filter(Boolean).join(delimiter)
  const out: NodeJS.ProcessEnv = { ...env, PATH: path }
  if (!out.AWS_VAULT_PROMPT) {
    if (process.platform === 'darwin') out.AWS_VAULT_PROMPT = 'osascript'
    else if (findExecutable('zenity', EXTRA_DIRS)) out.AWS_VAULT_PROMPT = 'zenity'
    else if (findExecutable('kdialog', EXTRA_DIRS)) out.AWS_VAULT_PROMPT = 'kdialog'
  }
  return out
}

/** Command and arguments for `aws <args>` with the connection's credentials (and region). */
export function awsCommand(conn: SshConnection, aws: string, args: string[], vault: string | null = null): { command: string; args: string[] } {
  const settings = conn.aws ?? {}
  const region = settings.region ? ['--region', settings.region] : []
  if (settings.vault && settings.profile) {
    if (!vault) throw new Error(VAULT_MISSING)
    return { command: vault, args: ['exec', settings.profile, '--', aws, ...args, ...region] }
  }
  const profile = settings.profile ? ['--profile', settings.profile] : []
  return { command: aws, args: [...args, ...profile, ...region] }
}

/** Arguments for the session itself. */
export function startSessionArgs(conn: SshConnection, instance: string): string[] {
  const document = conn.aws?.document ? ['--document-name', conn.aws.document] : []
  return ['ssm', 'start-session', '--target', instance, ...document]
}

const INSTANCE_ID = /^(i|mi)-[0-9a-f]{8,17}$/

/** Turn AWS CLI output from a failed call into an actionable message. */
export function awsFailure(conn: SshConnection, text: string): string | null {
  const host = conn.host
  if (/SessionManagerPlugin is not found/i.test(text)) return PLUGIN_MISSING
  if (/TargetNotConnected/.test(text)) return `${host} is not connected to Session Manager: its SSM agent is not running or cannot reach AWS.`
  if (/Unable to locate credentials|ExpiredToken|InvalidClientTokenId|UnrecognizedClient|security token included in the request is (invalid|expired)/i.test(text)) {
    return `No valid AWS credentials${conn.aws?.profile ? ` for the profile ${conn.aws.profile}` : ''}. Log in with the AWS CLI (or aws-vault) and try again.`
  }
  if (/The config profile \(.*\) could not be found|profile .* not found/i.test(text)) return `AWS profile not found: ${conn.aws?.profile ?? ''}. Check ~/.aws/config.`
  if (/AccessDenied/i.test(text)) return `AWS refused the session on ${host}: ${summarizeOutput(text, 300)}`
  if (/InvalidDocument/i.test(text)) return `Session document not found: ${conn.aws?.document ?? ''}.`
  if (/aws-vault: error/i.test(text)) return `aws-vault failed: ${summarizeOutput(text, 300)}`
  return null
}

/** No running instance has the Name tag; `hostSuggestions` holds close ones (possibly none). */
export class HostNotFoundError extends Error {
  constructor(
    message: string,
    readonly hostSuggestions: string[]
  ) {
    super(message)
    this.name = 'HostNotFoundError'
  }
}

/** Name tags that contain `name` or are contained in it, ignoring case: `staging` suggests `StagingWeb01`. */
export function closeNames(name: string, names: readonly string[], limit = 5): string[] {
  const wanted = name.toLowerCase()
  const close = names.filter((candidate) => {
    const lower = candidate.toLowerCase()
    return lower !== '' && (lower.includes(wanted) || wanted.includes(lower))
  })
  return [...new Set(close)].sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, limit)
}

/**
 * After a miss: the Name tags of running instances close to `conn.host`, for a "did you mean" hint. Empty when there
 * are none or the list cannot be read (the miss is reported either way).
 */
async function similarInstanceNames(conn: SshConnection, aws: string, vault: string | null, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string[]> {
  const list = awsCommand(
    conn,
    aws,
    [
      'ec2',
      'describe-instances',
      '--filters',
      'Name=instance-state-name,Values=running',
      '--query',
      "Reservations[].Instances[].Tags[?Key=='Name'].Value[]",
      '--output',
      'text'
    ],
    vault
  )
  try {
    const result = await runCapture(list.command, list.args, { env, signal, timeoutMs: 60_000, allowFailure: true, label: 'aws' })
    if (result.exitCode !== 0) return []
    // Text output separates values with tabs and lines; a Name tag may contain spaces.
    return closeNames(conn.host, result.stdout.split(/[\t\r\n]+/).map((value) => value.trim()))
  } catch {
    return []
  }
}

const instanceCache = new Map<string, { id: string; at: number }>()
const INSTANCE_TTL_MS = 10 * 60 * 1000

/** The instance id for `host`: as given when it is one, else the running instance whose Name tag it is. */
export async function resolveInstance(conn: SshConnection, aws: string, vault: string | null, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string> {
  const host = conn.host
  if (INSTANCE_ID.test(host)) return host
  const key = JSON.stringify([conn.aws?.profile ?? '', conn.aws?.region ?? '', conn.aws?.vault === true, host])
  const cached = instanceCache.get(key)
  if (cached && Date.now() - cached.at < INSTANCE_TTL_MS) return cached.id
  const lookup = awsCommand(
    conn,
    aws,
    [
      'ec2',
      'describe-instances',
      '--filters',
      `Name=tag:Name,Values=${host}`,
      'Name=instance-state-name,Values=running',
      '--query',
      'Reservations[].Instances[].InstanceId',
      '--output',
      'text'
    ],
    vault
  )
  const result = await runCapture(lookup.command, lookup.args, { env, signal, timeoutMs: 120_000, allowFailure: true, label: 'aws' })
  const text = `${result.stderr}\n${result.stdout}`
  if (result.exitCode !== 0) {
    throw new Error(awsFailure(conn, text) ?? `Could not look up the instance named ${host}: ${summarizeOutput(text, 300) || 'no output'}`)
  }
  const ids = result.stdout.split(/\s+/).filter((word) => INSTANCE_ID.test(word))
  if (ids.length === 0) {
    const similar = await similarInstanceNames(conn, aws, vault, env, signal)
    const hint = similar.length > 0 ? ` Did you mean ${similar.join(' or ')}?` : ' Use its instance id (i-…) or check the region.'
    throw new HostNotFoundError(`No running EC2 instance has the Name tag ${host}.${hint}`, similar)
  }
  if (ids.length > 1) throw new Error(`More than one running instance has the Name tag ${host} (${ids.join(', ')}). Use the instance id of the one you want.`)
  instanceCache.set(key, { id: ids[0], at: Date.now() })
  return ids[0]
}

/** Turn a failed run into an actionable message (null when it is a PHP failure the runner reports). */
export function ssmFailure(conn: SshConnection, output: SsmSessionOutput, awsStderr: string, exitCode: number | null): string | null {
  const host = conn.host
  if (output.state === 'preamble') {
    if (output.failedCode === NO_PROJECT_DIR) return `Project directory not found on ${host}: ${conn.path}`
    const text = `${awsStderr}\n${output.preamble}`
    return (
      awsFailure(conn, text) ??
      `The session on ${host} ended before PHP started${exitCode !== null ? ` (exit code ${exitCode})` : ''}: ${summarizeOutput(text, 400) || 'no output'}`
    )
  }
  const stderr = output.stderr
  if (conn.runAs && /sudo: .*(password is required|terminal is required|not in the sudoers|unknown user|not allowed)/i.test(stderr)) {
    return `Could not run PHP as ${conn.runAs} with sudo on ${host}: ${summarizeOutput(stderr, 200)}`
  }
  if ((output.exitCode === 127 || output.exitCode === 126) && /not found|No such file|cannot execute|Permission denied/i.test(stderr)) {
    return `PHP binary "${conn.phpBinary || 'php'}" not found on ${host}. Set the PHP binary for this server (e.g. /usr/bin/php8.3).`
  }
  if (output.state === 'body') return `The session on ${host} ended before PHP finished.`
  return null
}

const isSsm = (connection: Connection): connection is SshConnection => connection.type === 'ssh' && connection.aws !== undefined

export interface SsmTransportOptions {
  /** Resolve the AWS CLI (tests inject a fake). Defaults to findAwsCli(). */
  findCli?(): string | null
  /** Resolve aws-vault. Defaults to findAwsVault(). */
  findVault?(): string | null
}

export function createSsmTransport(options: SsmTransportOptions = {}): Transport {
  const findCli = options.findCli ?? (() => findAwsCli())
  const findVault = options.findVault ?? (() => findAwsVault())

  return {
    id: 'ssm',

    supports: isSsm,

    // Like ssh: the runner sees the server's paths and the session user's $HOME.
    payloadDefaults: (connection) => ({ projectPath: connection.path, homePath: '' }),

    async run(req: TransportRequest): Promise<TransportResult> {
      if (!isSsm(req.connection)) throw new Error('The Session Manager transport only runs Session Manager connections')
      const conn = req.connection
      const aws = findCli()
      if (!aws) throw new Error(AWS_MISSING)
      const vault = conn.aws?.vault ? findVault() : null
      const env = awsEnvironment(aws)
      const instance = await resolveInstance(conn, aws, vault, env, req.signal)
      const session = awsCommand(conn, aws, startSessionArgs(conn, instance), vault)

      const marker = `tbx${randomBytes(9).toString('hex')}`
      const flags = phpFlags({ debug: Boolean(conn.debug) })
      let stdin: NodeJS.WritableStream | null = null
      const output = new SsmSessionOutput(
        marker,
        // The plugin ends the session when its input ends, so stdin stays open until the run is over.
        () => stdin?.write(req.script),
        req.onStdout
      )

      const result = await spawnStreaming(
        { command: session.command, args: session.args, env },
        {
          timeoutMs: req.timeoutMs,
          signal: req.signal,
          onStdin: (stream) => {
            stdin = stream
            stream.write(ssmBootstrap(conn, Buffer.byteLength(req.script), marker, flags))
          },
          onStdout: (chunk) => {
            output.push(chunk)
            if (output.state === 'done') stdin?.end()
          },
          onTerminate: () => {
            const id = output.sessionId
            if (!id) return
            const end = awsCommand(conn, aws, ['ssm', 'terminate-session', '--session-id', id], vault)
            void runCapture(end.command, end.args, { env, timeoutMs: 30_000, allowFailure: true, label: 'aws' }).catch(() => undefined)
          }
        }
      )
      stdin = null
      if (result.spawnError) {
        if (result.spawnError.code === 'ENOENT') throw new Error(conn.aws?.vault ? VAULT_MISSING : AWS_MISSING)
        throw new Error(`Could not start ${session.command}: ${result.spawnError.message}`)
      }
      const stopped = result.timedOut || result.cancelled
      if (output.stderr) req.onStderr(output.stderr)
      if (!stopped && (output.state !== 'done' || output.exitCode !== 0)) {
        const failure = ssmFailure(conn, output, result.stderr, result.exitCode)
        if (failure && !output.stdout.trim()) throw new Error(failure)
      }
      const out: TransportResult = {
        stdout: output.stdout,
        stderr: output.stderr,
        exitCode: output.exitCode ?? (output.state === 'preamble' ? result.exitCode : null),
        timedOut: result.timedOut,
        cancelled: result.cancelled
      }
      if (result.outputLimitExceeded) {
        out.error = `Output limit exceeded (${Math.round(DEFAULT_MAX_OUTPUT_BYTES / 1048576)} MB); the PHP process was stopped.`
      }
      return out
    }
  }
}

export const ssmTransport = createSsmTransport()
