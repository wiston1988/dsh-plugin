import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { verifyRelease } from './verify-npm-release.mjs'

const pkg = { name: 'td-aidlc', version: '0.6.0' }
const tarball = 'https://registry.npmjs.org/td-aidlc/-/td-aidlc-0.6.0.tgz'
const integrity = 'sha512-' + createHash('sha512').update('插件').digest('base64')
const meta = {
  'dist-tags': { latest: pkg.version },
  versions: { [pkg.version]: { ...pkg, dist: { tarball, integrity } } },
  time: { [pkg.version]: new Date(0).toISOString() },
}

function simulation(responses) {
  let time = 0
  const events = []
  return { events, options: {
    now: () => time,
    wait: async ms => { time += ms },
    request: async url => {
      events.push([time, url])
      assert.ok(responses.length, '发生了多余的请求')
      return responses.shift()
    },
    installPackage: async (name, version) => events.push([time, name, version]),
  } }
}

test('元数据未就绪或 latest 未切换时只查元数据，随后原址下载并安装指定版本', async () => {
  const { events, options } = simulation([Response.json({}), Response.json({ ...meta, 'dist-tags': { latest: '0.5.0' } }),
    Response.json(meta), new Response('插件')])
  await verifyRelease(pkg, null, options)
  assert.deepEqual(events.slice(0, 3), [0, 10000, 20000].map(t => [t, 'https://registry.npmjs.org/td-aidlc?verify=' + t]))
  assert.deepEqual(events.slice(3), [[20000, tarball], [20000, pkg.name, pkg.version]])
})

test('发布后留出同步时间，遇到缓存的 404 等到过期再用同一地址下载', async () => {
  const { events, options } = simulation([Response.json(meta),
    new Response('未找到', { status: 404, headers: { 'cache-control': 'public, max-age=300', age: '255' } }),
    new Response('插件')])
  await verifyRelease(pkg, null, options)
  assert.deepEqual(events.slice(1), [[10000, tarball], [57000, tarball], [57000, pkg.name, pkg.version]])
})

test('元数据等待超时后不下载也不安装', async () => {
  const { events, options } = simulation([Response.json({})])
  await assert.rejects(verifyRelease(pkg, null, { ...options, timeout: 5000 }), /超时/)
  assert.equal(events.length, 1)
})

test('安装包内容不符时停止安装', async () => {
  const { events, options } = simulation([Response.json(meta), new Response('错误内容')])
  await assert.rejects(verifyRelease(pkg, null, options), /SHA-512/)
  assert.equal(events.length, 2)
})

test('本地发布包不符时不下载', async () => {
  const { events, options } = simulation([Response.json(meta)])
  await assert.rejects(verifyRelease(pkg, new URL(import.meta.url), options), /本地发布包/)
  assert.equal(events.length, 1)
})

test('隔离安装失败时验证失败', async () => {
  const { options } = simulation([Response.json(meta), new Response('插件')])
  options.installPackage = async () => { throw new Error('安装失败') }
  await assert.rejects(verifyRelease(pkg, null, options), /安装失败/)
})

test('带作用域的包查询时编码斜杠，下载和安装仍使用原始地址及完整包名', async () => {
  const name = '@wiston0311/dsh-git-graph'
  const url = 'https://registry.npmjs.org/@wiston0311/dsh-git-graph/-/dsh-git-graph-0.6.0.tgz'
  const release = { name, version: pkg.version, dist: { tarball: url, integrity } }
  const { events, options } = simulation([
    Response.json({ ...meta, versions: { [pkg.version]: release } }), new Response('插件'),
  ])
  await verifyRelease(release, null, options)
  assert.deepEqual(events, [
    [0, 'https://registry.npmjs.org/@wiston0311%2fdsh-git-graph?verify=0'],
    [10000, url],
    [10000, name, pkg.version],
  ])
})
