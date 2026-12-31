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

export function plan(version, indexed, previous) {
  if (previous === version) return false
  assert.ok(newer(version, indexed), '版本必须高于当前索引，禁止重复发布或降级')
  assert.ok(newer(version, previous), '禁止回退版本')
  return true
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
  const { versions } = index.plugins.find(plugin => plugin.name === pkg.name)
  const entry = { version: pkg.version, publishTimestamp, source: { type: 'npm', registry } }
  if (pkg.engines?.dsh) entry.engines = { dsh: pkg.engines.dsh }
  if (versions[0].version === pkg.version) {
    assert.deepEqual(versions[0], entry, '同版本索引记录冲突')
    return
  }
  assert.ok(newer(pkg.version, versions[0].version) && !versions.some(v => v.version === pkg.version),
    '索引已有相同或更新的版本')
  versions.unshift(entry)
}

async function run(action) {
  const plugin = process.env.PLUGIN
  const index = readJson('index.json')
  const entry = index.plugins.find(p => p.repository.directory === plugin)
  assert.ok(entry, '插件目录未收录在索引中')
  const file = plugin + '/package.json'
  const pkg = readJson(file)
  const { version } = pkg
  const indexed = entry.versions[0].version
  if (action === 'plan') {
    const previous = JSON.parse(execFileSync('git', ['show', process.env.BEFORE + ':' + file])).version
    if (!plan(version, indexed, previous)) {
      console.log(pkg.name, version, '版本未变，跳过发布')
      return
    }
  } else {
    parts(version)
    assert.equal(process.env.VERSION, version)
  }

  assert.equal(pkg.name, entry.name)
  assert.equal(pkg.repository.directory, plugin)
  assert.equal(pkg.repository.url.replace(/^git\+|\.git$/g, ''), 'https://github.com/wiston1988/dsh-plugin')
  assert.equal(pkg.publishConfig.registry, registry)
  if (action === 'plan') {
    output('version', version)
    output('indexed', indexed)
    output('title', entry.title.zh)
    console.log(pkg.name, '即将发布', version)
  } else if (action === 'npm') {
    const archive = plugin + '-' + version + '.tgz'
    const url = registry + pkg.name.replace('/', '%2f') + '?verify=' + Date.now()
    const request = { method: 'GET', url, redirect: 'error', timeout: 30000 }
    let response, body, meta
    try {
      response = await fetch(url, { redirect: request.redirect, signal: AbortSignal.timeout(request.timeout) })
      body = await response.text()
      if (!response.ok) throw new Error('查询 npm 版本失败')
      meta = JSON.parse(body)
    } catch (error) {
      throw new Error(JSON.stringify({ request, status: response?.status,
        headers: response && Object.fromEntries(response.headers), body }), { cause: error })
    }
    if (needsPublish(version, meta, readFileSync(archive))) {
      execFileSync('npm', ['publish', './' + archive, '--ignore-scripts', '--access=public', '--provenance',
        '--registry=' + registry], { stdio: 'inherit' })
    }
    const result = await verifyRelease(pkg, archive, { timeout: 20 * 60_000 })
    output('timestamp', result.publishTimestamp)
  } else if (action === 'index') {
    updateIndex(index, pkg, Number(process.env.TIMESTAMP))
    writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n')
  } else {
    throw new Error('未知发布操作')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run(process.argv[2])
}
