import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { needsPublish, plan, updateIndex } from './release-plugin.mjs'

test('仅升级正式版本才发布，配置变更跳过', () => {
  assert.equal(plan('1.1.0', '1.1.0', '1.1.0'), false)
  assert.equal(plan('1.2.0', '1.1.0', '1.2.0'), false)
  assert.equal(plan('1.10.0', '1.9.9', '1.9.9'), true)
  assert.throws(() => plan('1.2.0', '1.1.0', '1.3.0'), /回退/)
  for (const v of ['1.2.0-beta', '1.0.0', '1.1.0', '1.01.0', '1.2.0\n']) {
    assert.throws(() => plan(v, '1.1.0', '1.1.1'))
  }
})

test('重试仅接受完全相同的已发布包，禁止降级', () => {
  const bytes = Buffer.from('原包')
  const dist = { integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') }
  const meta = { 'dist-tags': { latest: '1.2.0' }, versions: { '1.2.0': { dist } } }
  assert.ok(needsPublish('1.2.1', meta, bytes))
  assert.equal(needsPublish('1.2.0', meta, bytes), false)
  assert.throws(() => needsPublish('1.2.0', meta, Buffer.from('不同的包')))
  assert.throws(() => needsPublish('1.1.0', meta, bytes))
})

test('索引只添加当前包，保留历史，重试不重复并校验时间', () => {
  const pkg = { name: 'td-aidlc', version: '1.2.0', engines: { dsh: '0.3.0-rc.3' } }
  const versions = [{ version: '1.1.0' }]
  const index = { plugins: [{ name: '其他' }, { name: 'td-aidlc', versions }] }
  updateIndex(index, pkg, 123)
  updateIndex(index, pkg, 123)
  assert.equal(versions.length, 2)
  assert.equal(versions[0].publishTimestamp, 123)
  assert.equal(versions[1].version, '1.1.0')
  assert.throws(() => updateIndex(index, pkg, 456))
  assert.throws(() => updateIndex(index, pkg, NaN))
  assert.throws(() => updateIndex(index, { ...pkg, version: '1.1.0' }, 123))
})

test('带作用域的插件按包名更新索引，只收录 DSH 版本约束', () => {
  const graph = '@wiston0311/dsh-git-graph'
  const sidebar = '@wiston0311/dsh-better-sidebar'
  const index = { plugins: [graph, sidebar, 'td-aidlc'].map(name => ({ name, versions: [{ version: '1.0.0' }] })) }
  const engines = { node: '>=20' }
  updateIndex(index, { name: graph, version: '1.0.1', engines }, 123)
  updateIndex(index, { name: sidebar, version: '1.1.0', engines: { ...engines, dsh: '>=0.3.0' } }, 456)
  const [git, side, td] = index.plugins
  assert.equal(git.versions[0].version, '1.0.1')
  assert.ok(!('engines' in git.versions[0]))
  assert.deepEqual(side.versions[0].engines, { dsh: '>=0.3.0' })
  assert.deepEqual(td.versions, [{ version: '1.0.0' }])
})
