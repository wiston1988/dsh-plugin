import { installAnchor } from './host.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readDomainKnowledge, selectDomainKnowledge, validateDomainChange } from '../engine/domain/index.js'
import { mapPath, orderGlossary } from './fixtures.js'

const parseYaml = createRequire(installAnchor)('js-yaml').load
const map = [
  '# 领域地图', '## 领域定义', '\x60\x60\x60yaml',
  'domains:',
  '  - {id: ordering, name: 订单, description: 订单状态, paths: [order-service/]}',
  '  - {id: refund, name: 退款, description: 退款状态}',
  '  - {id: marketing, name: 营销, description: 优惠券}',
  '\x60\x60\x60', '', '## 领域关系', '\x60\x60\x60yaml',
  'relationships:',
  '  - {from: ordering, to: refund, description: 订单取消触发退款}',
  '  - {from: refund, to: marketing, description: 退券}',
  '\x60\x60\x60',
].join('\n')
const old = 'aidlc/knowledge/domains/ordering/adr/0001-old.md'
const replacement = 'aidlc/knowledge/domains/ordering/adr/0002-new.md'
const global = 'aidlc/knowledge/adr/0001-all.md'
const refund = 'aidlc/knowledge/domains/refund/GLOSSARY.md'
const marketing = 'aidlc/knowledge/domains/marketing/GLOSSARY.md'
const documents = {
  [mapPath]: map, [old]: '# 旧的履约策略', [replacement]: '# 新的履约策略\n替代决定：' + old,
  [global]: '# 全局审计', [orderGlossary]: '**状态**：履约进度。', [refund]: '**状态**：资金进度。', [marketing]: '**优惠券**：折扣凭据。',
}

function snapshot(extra = {}) {
  const files = { ...documents, ...extra }
  const entries = path => Object.keys(files).filter(key => key.startsWith(path + '/')).map(key => ({ name: key.slice(path.length + 1) }))
  const fs = {
    stat: async path => files[path] !== undefined ? { type: 'file', size: Buffer.byteLength(files[path]) }
      : entries(path).length ? { type: 'directory' } : null,
    listDir: async path => entries(path),
    readText: async path => files[path],
  }
  return readDomainKnowledge({ fs }, path => path, undefined, parseYaml)
}

test('同一快照按单元需求、目录、单跳关系选取知识，旧 ADR 解析到当前版本', async () => {
  const source = await snapshot()
  const view = selectDomainKnowledge(source, {
    bindings: [{ id: 'FR1', terms: ['ordering::状态'], adrs: ['ordering::ADR-0001'] }, { id: 'FR2', domains: ['marketing'] }],
    unit: { requirements: ['FR1.1'] },
  })
  assert.deepEqual(view.index.selectedDomains, ['ordering'])
  assert.deepEqual(view.index.selectedAdrs, ['ordering::ADR-0002'])
  assert.deepEqual(view.excerpts.map(row => row.path), [global, replacement, orderGlossary, refund])
  assert.doesNotMatch(JSON.stringify(view), /旧的履约策略|折扣凭据/)
  const byPath = selectDomainKnowledge(source, { paths: ['order-service/src/Main.java'] })
  assert.deepEqual(byPath.index.selectedDomains, ['ordering'])
  assert.deepEqual(selectDomainKnowledge(source).excerpts.map(row => row.path), [global])
  assert.equal(byPath.fingerprint, view.fingerprint)
  assert.notEqual((await snapshot({ [marketing]: '**优惠券**：新的定义。' })).fingerprint, source.fingerprint)
})

test('超长词表优先展示明确引用的词，预算耗尽后仍列必读原文', async () => {
  const large = '**订单**：' + '长'.repeat(4000) + '\n**订单行**：明细。'
  const bindings = [{ terms: ['ordering::订单行'] }]
  const selected = selectDomainKnowledge(await snapshot({ [orderGlossary]: large }), { bindings })
  assert.equal(selected.excerpts.find(row => row.path === orderGlossary).content, '**订单行**：明细。')
  assert.deepEqual(selected.index.requiredReads.map(row => row.path), [orderGlossary])
  const extra = Object.fromEntries([2, 3, 4, 5].map(i => ['aidlc/knowledge/adr/000' + i + '-test.md', '长'.repeat(4000)]))
  const full = selectDomainKnowledge(await snapshot(extra), { bindings })
  assert.equal(full.excerpts.reduce((sum, row) => sum + row.content.length, 0), 12000)
  assert.ok(full.index.requiredReads.some(row => row.path === orderGlossary))
  assert.ok(full.index.requiredReads.some(row => row.path === replacement))
})

test('地图拒绝悬空关系和重复标识，ADR 拒绝重复编号与循环替代，词条更新只影响自身', async () => {
  await assert.rejects(snapshot({ [mapPath]: map.replace('to: refund', 'to: unknown') }), /领域关系/)
  await assert.rejects(snapshot({ [mapPath]: map.replace('id: refund', 'id: ordering') }), /唯一小写标识/)
  await assert.rejects(snapshot({ [old]: '替代决定：' + replacement }), /循环替代/)
  await assert.rejects(snapshot({ [old.replace('old', 'copy')]: '# 另一个决定' }), /编号重复/)
  const current = await snapshot()
  const before = documents[orderGlossary] + '\n**订单号**：唯一编号。'
  const changes = validateDomainChange(current, orderGlossary, before, before.replace('履约进度', '最新进度')).changes
  assert.deepEqual(changes.map(row => [row.key, row.operation]), [['ordering::状态', 'update']])
})
