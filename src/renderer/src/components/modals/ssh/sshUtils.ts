import type { Connection, SshConnection, SshHost } from '@shared/types'
import type { SshConnectionInput } from '../../../stores/connections'
import { isAbsoluteHostPath } from '../docker/dockerUtils'

/**
 * Pure logic of the SSH connection form: host hints from ~/.ssh/config, the suggested name, validation that mirrors
 * the main process, and the conversion to a connection. The same form makes Session Manager connections (`via`
 * 'ssm'), where the host is an EC2 instance id or Name tag.
 */

export type SshVia = 'ssh' | 'ssm'

export interface SshFormState {
  via: SshVia
  host: string
  /** Text field; '' = the default (22 or what ~/.ssh/config says). */
  port: string
  path: string
  hostPath: string
  phpBinary: string
  name: string
  production: boolean
  /** Session Manager only. */
  awsProfile: string
  awsRegion: string
  awsDocument: string
  awsVault: boolean
  runAs: string
}

export type SshFormErrors = Partial<Record<keyof SshFormState, string>>

/** Same rule as the main process: a Host alias, host or user@host, never starting with a dash (an ssh option). */
export const SSH_HOST = /^[A-Za-z0-9_][A-Za-z0-9_.@%:-]*$/

export function emptySshForm(): SshFormState {
  return {
    via: 'ssh',
    host: '',
    port: '',
    path: '',
    hostPath: '',
    phpBinary: '',
    name: '',
    production: false,
    awsProfile: '',
    awsRegion: '',
    awsDocument: '',
    awsVault: false,
    runAs: ''
  }
}

export function sshFormFrom(conn: SshConnection): SshFormState {
  return {
    host: conn.host,
    port: conn.port ? String(conn.port) : '',
    path: conn.path,
    hostPath: conn.hostPath ?? '',
    phpBinary: conn.phpBinary ?? '',
    name: conn.name,
    production: conn.production === true,
    via: conn.aws ? 'ssm' : 'ssh',
    awsProfile: conn.aws?.profile ?? '',
    awsRegion: conn.aws?.region ?? '',
    awsDocument: conn.aws?.document ?? '',
    awsVault: conn.aws?.vault === true,
    runAs: conn.runAs ?? ''
  }
}

/** Same rules as the main process for the Session Manager fields. */
export const AWS_PROFILE = /^[A-Za-z0-9_.@+=,-]{1,128}$/
export const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/
export const SSM_DOCUMENT = /^[A-Za-z0-9_.:/-]{3,256}$/
export const UNIX_USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/

/** Saved Session Manager connections for the form's list, most recently used first, without the one being edited. */
export function savedSsmServers(list: readonly Connection[], editingId: string | null = null): SshConnection[] {
  return list
    .filter((conn): conn is SshConnection => conn.type === 'ssh' && conn.aws !== undefined && conn.id !== editingId)
    .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || b.createdAt - a.createdAt)
}

/** Second line of a saved server in the list: "StagingWeb01 · work · /var/www/app/current". */
export function ssmServerHint(conn: SshConnection): string {
  return [conn.host, conn.aws?.profile, conn.path].filter(Boolean).join(' · ')
}

/** The form filled from a saved Session Manager connection, so Connect opens that connection again. */
export function ssmFormFromSaved(conn: SshConnection): SshFormState {
  return { ...sshFormFrom(conn), via: 'ssm', port: '' }
}

function trimSlashes(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

/** What an alias resolves to, for the host list: "deploy@203.0.113.7:2222" ('' when the block sets nothing). */
export function sshHostHint(host: SshHost): string {
  if (!host.hostName && !host.user && !host.port) return ''
  return `${host.user ? `${host.user}@` : ''}${host.hostName || host.alias}${host.port ? `:${host.port}` : ''}`
}

export function findSshHost(list: readonly SshHost[], value: string): SshHost | null {
  const wanted = value.trim()
  return wanted ? (list.find((h) => h.alias === wanted) ?? null) : null
}

/** Default name: the host without the user, plus the project folder name ("prod-web shop"). */
export function suggestSshName(host: string, path: string): string {
  const server = host.trim().replace(/^[^@]*@/, '')
  const folder = trimSlashes(path.trim()).split('/').pop() ?? ''
  return [server, folder].filter(Boolean).join(' ')
}

/**
 * Keep the name in step with host and path while it still holds the last suggestion (or is empty). Returns the
 * next name and the suggestion to compare against next time. `last` null (edit mode) leaves the name alone.
 */
export function applySshName(form: SshFormState, last: string | null): { name: string; suggested: string | null } {
  const suggestion = suggestSshName(form.host, form.path)
  if (last === null && form.name.trim() !== '') return { name: form.name, suggested: null }
  if (form.name === last || form.name.trim() === '') return { name: suggestion, suggested: suggestion }
  return { name: form.name, suggested: suggestion }
}

export function validateSshForm(form: SshFormState): SshFormErrors {
  const errors: SshFormErrors = {}
  const host = form.host.trim()
  const ssm = form.via === 'ssm'
  if (!host) errors.host = ssm ? 'Enter an instance id or the Name tag of the instance.' : 'Choose a host from your ssh config or enter one.'
  else if (!SSH_HOST.test(host)) errors.host = ssm ? 'Enter an instance id (i-…) or a Name tag without spaces.' : 'Enter a Host alias, a host name or user@host.'
  const port = form.port.trim()
  if (!ssm && port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) errors.port = 'Use a port from 1 to 65535.'
  if (ssm) {
    const profile = form.awsProfile.trim()
    if (profile && !AWS_PROFILE.test(profile)) errors.awsProfile = 'Use a profile name from ~/.aws/config.'
    if (form.awsVault && !profile) errors.awsProfile = 'aws-vault needs a profile.'
    const region = form.awsRegion.trim()
    if (region && !AWS_REGION.test(region)) errors.awsRegion = 'Use a region such as us-east-1.'
    const document = form.awsDocument.trim()
    if (document && !SSM_DOCUMENT.test(document)) errors.awsDocument = 'Use a session document name.'
    const runAs = form.runAs.trim()
    if (runAs && !UNIX_USER.test(runAs)) errors.runAs = 'Use a user name such as www-data.'
  }
  const path = form.path.trim()
  if (path && !path.startsWith('/')) errors.path = 'Use an absolute path, for example /var/www/app.'
  const hostPath = form.hostPath.trim()
  if (hostPath && !isAbsoluteHostPath(hostPath)) errors.hostPath = 'Use an absolute path.'
  return errors
}

/** Trimmed connection fields. Empty optional fields are sent as '' (or an undefined port) so saving clears them. */
export function sshInput(form: SshFormState): SshConnectionInput {
  const host = form.host.trim()
  const path = trimSlashes(form.path.trim())
  const port = form.port.trim()
  const ssm = form.via === 'ssm'
  return {
    host,
    port: !ssm && port ? Number(port) : undefined,
    path,
    hostPath: form.hostPath.trim(),
    phpBinary: form.phpBinary.trim(),
    name: form.name.trim() || suggestSshName(host, path) || host,
    production: form.production,
    aws: ssm
      ? {
          profile: form.awsProfile.trim(),
          region: form.awsRegion.trim(),
          document: form.awsDocument.trim(),
          vault: form.awsVault && form.awsProfile.trim() !== ''
        }
      : undefined,
    runAs: ssm ? form.runAs.trim() : ''
  }
}

/**
 * Text config: a server connection as a small JSON block that can be pasted into the form, for sharing a server's
 * settings (in a password manager note, a wiki). `kind` marks it as ours; `version` lets the format change later.
 * The local folder is left out: it only makes sense on one machine.
 */
export const SERVER_CONFIG_KIND = 'tinkerbox-server'
const SERVER_CONFIG_VERSION = 1

export function sshConfigText(form: SshFormState): string {
  const input = sshInput(form)
  const ssm = form.via === 'ssm'
  const config: Record<string, unknown> = { kind: SERVER_CONFIG_KIND, version: SERVER_CONFIG_VERSION, name: input.name, via: form.via, host: input.host }
  if (!ssm && input.port) config.port = input.port
  config.path = input.path
  if (input.phpBinary) config.phpBinary = input.phpBinary
  if (ssm) {
    const aws = Object.fromEntries(Object.entries(input.aws ?? {}).filter(([, value]) => value !== '' && value !== false))
    if (Object.keys(aws).length > 0) config.aws = aws
    if (input.runAs) config.runAs = input.runAs
  }
  if (input.production) config.production = true
  return JSON.stringify(config, null, 2)
}

/** The config key for a form field, for error messages about a pasted config. */
const CONFIG_KEYS: Partial<Record<keyof SshFormState, string>> = {
  awsProfile: 'aws.profile',
  awsRegion: 'aws.region',
  awsDocument: 'aws.document'
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '')

/**
 * Read a pasted text config into the form (keeping `current`'s local folder). Accepts the block on its own or inside
 * a ``` fence. Returns the first problem as `error` when it is not a config or a field is invalid.
 */
export function parseSshConfigText(pasted: string, current: SshFormState = emptySshForm()): { form: SshFormState } | { error: string } {
  const body = pasted
    .trim()
    .replace(/^```[\w-]*\s*\n?/, '')
    .replace(/\n?```$/, '')
    .trim()
  if (!body) return { error: 'Paste a server config.' }
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return { error: 'That is not a server config: it should be a JSON block starting with {.' }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'That is not a server config: it should be a JSON object.' }
  const config = raw as Record<string, unknown>
  if (config.kind !== SERVER_CONFIG_KIND) return { error: `That is not a server config: "kind" should be "${SERVER_CONFIG_KIND}".` }
  if (typeof config.version === 'number' && config.version > SERVER_CONFIG_VERSION) {
    return { error: 'This config was made by a newer version of Tinkerbox. Update Tinkerbox to read it.' }
  }
  const aws = typeof config.aws === 'object' && config.aws !== null ? (config.aws as Record<string, unknown>) : null
  const via: SshVia = config.via === 'ssm' || config.via === 'ssh' ? config.via : aws ? 'ssm' : 'ssh'
  const form: SshFormState = {
    ...emptySshForm(),
    via,
    host: text(config.host),
    port: via === 'ssh' ? text(config.port) : '',
    path: text(config.path),
    phpBinary: text(config.phpBinary),
    name: text(config.name),
    production: config.production === true,
    hostPath: current.hostPath,
    awsProfile: via === 'ssm' ? text(aws?.profile) : '',
    awsRegion: via === 'ssm' ? text(aws?.region) : '',
    awsDocument: via === 'ssm' ? text(aws?.document) : '',
    awsVault: via === 'ssm' && aws?.vault === true,
    runAs: via === 'ssm' ? text(config.runAs) : ''
  }
  const errors = validateSshForm(form)
  const first = Object.entries(errors)[0] as [keyof SshFormState, string] | undefined
  if (first) return { error: `"${CONFIG_KEYS[first[0]] ?? first[0]}" in the config: ${first[1]}` }
  return { form }
}
