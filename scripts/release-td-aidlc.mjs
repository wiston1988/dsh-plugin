import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { verifyRelease } from './verify-npm-release.mjs'

const registry = 'https://registry.npmjs.org/'
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const output = (key, value) => appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + value + '\n')

function parts(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, '只允许正式版本')
  return version.split('.').map(BigInt)
}

function newer(version, base) {
  const left = parts(version)
  const right = parts(base)
  const i = left.findIndex((value, i) => value !== right[i])
  return i !== -1 && left[i] > right[i]
}

export function plan(version, indexed, previous, manual) {
  parts(version)
  if (previous === version || manual === false) return 'preview'
  assert.ok(newer(version, indexed), '版本必须高于当前索引，禁止重复发布或降级')
  if (previous) assert.ok(newer(version, previous), '禁止回退版本')
  return 'publish'
}

export function needsPublish(version, meta, bytes) {
  const latest = meta['dist-tags'].latest
  const existing = meta.versions[version]
  if (existing) {
    assert.equal(existing.dist.integrity, 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
      '同版本的 npm 安装包与本次打包内容不同')
    assert.ok(latest === version || newer(version, latest), '已有更新版本，停止发布')
    return false
  }
  assert.ok(newer(version, latest), '禁止覆盖 npm 当前版本')
  return true
}

export function updateIndex(index, pkg, publishTimestamp) {
  assert.ok(Number.isSafeInteger(publishTimestamp) && publishTimestamp > 0, '发布时间无效')
  const { versions } = index.plugins.find(plugin => plugin.name === 'td-aidlc')
  const entry = { version: pkg.version, publishTimestamp, source: { type: 'npm', registry }, engines: pkg.engines }
  if (versions[0].version === pkg.version) {
    assert.deepEqual(versions[0], entry, '同版本索引记录冲突')
    return
  }
  assert.ok(newer(pkg.version, versions[0].version) && !versions.some(v => v.version === pkg.version),
    '索引已有相同或更新的版本')
  versions.unshift(entry)
}

async function run(action) {
  const pkg = readJson('td-aidlc/package.json')
  const { version } = pkg
  assert.equal(pkg.name, 'td-aidlc')
  parts(version)
  assert.equal(pkg.publishConfig.registry, registry)
  assert.equal(pkg.repository.url, 'git+https://github.com/wiston1988/dsh-plugin.git')
  const index = readJson('index.json')
  const archive = 'td-aidlc-' + version + '.tgz'
  if (action === 'plan') {
    const pushed = process.env.GITHUB_EVENT_NAME === 'push'
    const previous = pushed ? JSON.parse(execFileSync('git', ['show', process.env.BEFORE + ':td-aidlc/package.json'])).version : null
    const indexed = index.plugins.find(p => p.name === pkg.name).versions[0].version
    const mode = plan(version, indexed, previous, pushed ? undefined : process.env.PUBLISH === 'true')
    output('mode', mode)
    output('version', version)
    console.log('本次操作', mode, version)
  } else if (action === 'npm') {
    assert.equal(process.env.VERSION, version)
    const url = registry + pkg.name + '?verify=' + Date.now()
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error(JSON.stringify({ method: 'GET', url, status: response.status,
      headers: Object.fromEntries(response.headers), body: await response.text() }))
    if (needsPublish(version, await response.json(), readFileSync(archive))) {
      execFileSync('npm', ['publish', './' + archive, '--ignore-scripts', '--access=public', '--provenance',
        '--registry=' + registry], { stdio: 'inherit' })
    }
    const result = await verifyRelease(pkg, archive, { timeout: 20 * 60_000 })
    output('timestamp', result.publishTimestamp)
  } else if (action === 'index') {
    assert.equal(process.env.VERSION, version)
    updateIndex(index, pkg, Number(process.env.TIMESTAMP))
    writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n')
  } else {
    throw new Error('未知发布操作')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run(process.argv[2])
}
