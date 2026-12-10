import { describe, expect, it } from 'vitest'
import type { Connection, SshConnection } from '@shared/types'
import {
  applySshName,
  emptySshForm,
  findSshHost,
  sshFormFrom,
  sshHostHint,
  parseSshConfigText,
  sshConfigText,
  sshInput,
  savedSsmServers,
  ssmFormFromSaved,
  ssmServerHint,
  suggestSshName,
  validateSshForm
} from '@/components/modals/ssh/sshUtils'

describe('ssh hosts', () => {
  it('describes what an alias points to', () => {
    expect(sshHostHint({ alias: 'prod-web', hostName: '203.0.113.7', user: 'deploy', port: 2222 })).toBe('deploy@203.0.113.7:2222')
    expect(sshHostHint({ alias: 'box', hostName: '', user: 'me', port: 0 })).toBe('me@box')
    expect(sshHostHint({ alias: 'bare', hostName: '', user: '', port: 0 })).toBe('')
  })

  it('finds hosts by alias only', () => {
    const list = [{ alias: 'prod-web', hostName: 'web.example.com', user: '', port: 0 }]
    expect(findSshHost(list, ' prod-web ')?.hostName).toBe('web.example.com')
    expect(findSshHost(list, 'web.example.com')).toBeNull()
    expect(findSshHost(list, '')).toBeNull()
  })
})

describe('ssh form name', () => {
  it('suggests host plus project folder, without the user', () => {
    expect(suggestSshName('prod-web', '/var/www/shop/')).toBe('prod-web shop')
    expect(suggestSshName('deploy@203.0.113.7', '')).toBe('203.0.113.7')
    expect(suggestSshName('', '/srv/app')).toBe('app')
  })

  it('follows host and path until the name is edited', () => {
    let form = { ...emptySshForm(), host: 'prod-web' }
    let step = applySshName(form, '')
    expect(step.name).toBe('prod-web')
    form = { ...form, name: step.name, path: '/var/www/shop' }
    step = applySshName(form, step.suggested)
    expect(step.name).toBe('prod-web shop')
    form = { ...form, name: 'Shop live', path: '/var/www/shop2' }
    expect(applySshName(form, step.suggested).name).toBe('Shop live')
  })

  it('keeps a saved name in edit mode and fills an empty one', () => {
    const form = { ...emptySshForm(), host: 'prod-web', path: '/srv/x', name: 'Saved' }
    expect(applySshName(form, null)).toEqual({ name: 'Saved', suggested: null })
    expect(applySshName({ ...form, name: '' }, null).name).toBe('prod-web x')
  })
})

describe('ssh form validation', () => {
  it('mirrors the main process rules', () => {
    expect(validateSshForm(emptySshForm()).host).toBeTruthy()
    // A leading dash would turn the host into an ssh option.
    expect(validateSshForm({ ...emptySshForm(), host: '-oProxyCommand=x' }).host).toBeTruthy()
    expect(validateSshForm({ ...emptySshForm(), host: 'my host' }).host).toBeTruthy()
    const errors = validateSshForm({ ...emptySshForm(), host: 'deploy@web-1.example.com', port: '70000', path: 'var/www', hostPath: 'code' })
    expect(Object.keys(errors).sort()).toEqual(['hostPath', 'path', 'port'])
    expect(validateSshForm({ ...emptySshForm(), host: 'prod-web', port: 'abc' }).port).toBeTruthy()
    expect(validateSshForm({ ...emptySshForm(), host: 'prod-web', port: '2222', path: '/var/www/app', hostPath: '/Users/me/app' })).toEqual({})
  })

  it('converts the form to a connection and back', () => {
    const input = sshInput({ ...emptySshForm(), host: ' prod-web ', port: ' 2222 ', path: '/var/www/shop/', hostPath: ' ', name: ' ', production: true })
    expect(input).toEqual({
      host: 'prod-web',
      port: 2222,
      path: '/var/www/shop',
      hostPath: '',
      phpBinary: '',
      name: 'prod-web shop',
      production: true,
      aws: undefined,
      runAs: ''
    })
    expect(sshInput({ ...emptySshForm(), host: 'x' }).port).toBeUndefined()
    const conn: SshConnection = { id: 'ssh-1', type: 'ssh', name: 'Shop', host: 'prod-web', port: 2222, path: '/srv', createdAt: 1, production: true }
    expect(sshFormFrom(conn)).toEqual({ ...emptySshForm(), host: 'prod-web', port: '2222', path: '/srv', name: 'Shop', production: true })
  })

  it('converts a Session Manager form, without the port', () => {
    const form = {
      ...emptySshForm(),
      via: 'ssm' as const,
      host: 'StagingWeb01',
      port: '2222',
      path: '/var/www/app/current',
      awsProfile: ' work ',
      awsRegion: 'us-east-1',
      awsDocument: 'Shell-AsDeployUser',
      awsVault: true,
      runAs: 'www-data'
    }
    expect(validateSshForm(form)).toEqual({})
    const input = sshInput(form)
    expect(input.port).toBeUndefined()
    expect(input.aws).toEqual({ profile: 'work', region: 'us-east-1', document: 'Shell-AsDeployUser', vault: true })
    expect(input.runAs).toBe('www-data')
    const conn: SshConnection = { id: 'ssh-2', type: 'ssh', createdAt: 1, ...input, name: input.name, host: input.host, path: input.path }
    expect(sshFormFrom(conn)).toMatchObject({ via: 'ssm', awsProfile: 'work', awsVault: true, runAs: 'www-data', port: '' })
    expect(Object.keys(validateSshForm({ ...form, awsProfile: '', awsRegion: 'Ireland', runAs: 'www data' })).sort()).toEqual(['awsProfile', 'awsRegion', 'runAs'])
  })
})

describe('saved Session Manager servers', () => {
  const staging: SshConnection = {
    id: 'ssm-1',
    type: 'ssh',
    name: 'staging',
    host: 'StagingWeb01',
    path: '/var/www/app/current',
    createdAt: 1,
    lastUsedAt: 5,
    aws: { profile: 'work', region: 'us-east-1', document: 'Shell-AsDeployUser', vault: true },
    runAs: 'www-data',
    phpBinary: '/usr/bin/php8.4'
  }
  const main: SshConnection = { ...staging, id: 'ssm-2', name: 'main', host: 'ProdWeb01', lastUsedAt: 9 }
  const plain: Connection = { id: 'ssh-1', type: 'ssh', name: 'web', host: 'prod-web', path: '/srv', createdAt: 1, lastUsedAt: 20 }
  const local: Connection = { id: 'local-1', type: 'local', name: 'app', path: '/code/app', createdAt: 1 }

  it('lists Session Manager connections only, most recently used first, without the one being edited', () => {
    expect(savedSsmServers([staging, plain, main, local]).map((conn) => conn.id)).toEqual(['ssm-2', 'ssm-1'])
    expect(savedSsmServers([staging, main], 'ssm-2').map((conn) => conn.id)).toEqual(['ssm-1'])
    expect(ssmServerHint(staging)).toBe('StagingWeb01 · work · /var/www/app/current')
  })

  it('fills the form so that Connect opens the same connection again', () => {
    const form = ssmFormFromSaved(staging)
    expect(form).toMatchObject({
      via: 'ssm',
      host: 'StagingWeb01',
      path: '/var/www/app/current',
      awsProfile: 'work',
      awsRegion: 'us-east-1',
      awsDocument: 'Shell-AsDeployUser',
      awsVault: true,
      runAs: 'www-data',
      phpBinary: '/usr/bin/php8.4',
      name: 'staging'
    })
    expect(sshInput(form)).toMatchObject({ host: staging.host, path: staging.path, aws: staging.aws, runAs: 'www-data', name: 'staging' })
  })
})

describe('server text config', () => {
  const staging = {
    ...emptySshForm(),
    via: 'ssm' as const,
    host: 'StagingWeb01',
    path: '/var/www/app/current',
    name: 'staging',
    awsProfile: 'work',
    awsRegion: 'us-east-1',
    awsDocument: 'Shell-AsDeployUser',
    awsVault: true,
    runAs: 'www-data',
    hostPath: '/Users/me/app'
  }

  it('writes only what is set, without the local folder', () => {
    expect(JSON.parse(sshConfigText(staging))).toEqual({
      kind: 'tinkerbox-server',
      version: 1,
      name: 'staging',
      via: 'ssm',
      host: 'StagingWeb01',
      path: '/var/www/app/current',
      aws: { profile: 'work', region: 'us-east-1', document: 'Shell-AsDeployUser', vault: true },
      runAs: 'www-data'
    })
    const ssh = JSON.parse(sshConfigText({ ...emptySshForm(), host: 'deploy@web-1', port: '2222', path: '/srv', production: true }))
    expect(ssh).toEqual({ kind: 'tinkerbox-server', version: 1, name: 'web-1 srv', via: 'ssh', host: 'deploy@web-1', port: 2222, path: '/srv', production: true })
  })

  it('reads back what it wrote, also inside a code fence, and keeps the local folder of the form', () => {
    const current = { ...emptySshForm(), hostPath: '/Users/me/checkout' }
    const parsed = parseSshConfigText(sshConfigText(staging), current)
    expect(parsed).toEqual({ form: { ...staging, hostPath: '/Users/me/checkout' } })
    const fenced = parseSshConfigText('```json\n' + sshConfigText(staging) + '\n```\n')
    expect('form' in fenced && fenced.form.host).toBe('StagingWeb01')
  })

  it('explains what is wrong with a pasted block', () => {
    const error = (pasted: string): string => {
      const result = parseSshConfigText(pasted)
      return 'error' in result ? result.error : ''
    }
    expect(error('')).toMatch(/Paste a server config/)
    expect(error('host: web-1')).toMatch(/JSON block/)
    expect(error('[1]')).toMatch(/JSON object/)
    expect(error('{"host": "web-1"}')).toMatch(/"kind" should be "tinkerbox-server"/)
    expect(error('{"kind": "tinkerbox-server", "version": 2, "host": "web-1"}')).toMatch(/newer version of Tinkerbox/)
    expect(error('{"kind": "tinkerbox-server", "via": "ssm", "host": "web-1", "aws": {"region": "Ireland"}}')).toBe(
      '"aws.region" in the config: Use a region such as us-east-1.'
    )
    expect(error('{"kind": "tinkerbox-server", "host": "-oProxyCommand=x"}')).toMatch(/^"host" in the config/)
  })
})
