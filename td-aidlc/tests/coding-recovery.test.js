import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runCycles } from '../engine/red-green.js'
import { implementationPlan } from '../engine/verification.js'
import { requireCycles, coverageReport } from '../engine/testing.js'

const change = { id: 'expand', target: '展开', acceptance: ['展开历史'], testPath: 'nav.test.js', seam: '导航组件',
  command: 'node nav.test.js', redSignal: 'HISTORY_MISSING', expected: '需求规定展开列表', mockSource: '真实组件' }
const regression = { id: 'new', kind: 'regression', target: '保留新建', acceptance: ['本体新建'], command: 'node original.test.js', testPath: 'original.test.js' }
const resource = { id: 'logo', kind: 'resource', target: '验证标志', acceptance: ['标志替换'], command: 'node logo.test.js', testPath: 'logo.test.js' }
function plan(checks) {
  const task = { route: 'express', plan: { lightExecution: true }, testDecisions: { 可观察结果: checks.flatMap(c => c.acceptance ?? []), 测试入口: ['导航组件'] } }
  return implementationPlan({ scope: '导航', tdd: true, typecheckGap: '无类型系统', suiteGap: '无统一回归命令', checks }, task, [])
}
async function setup(t, checks, runs) {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'aidlc-cycle-')))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  const task = { implementation: plan(checks), planDigest: '批准计划', history: [] }
  const attempts = [], proofs = []
  let output
  const args = { workspace, task, slot: { scope: { id: 'task' } }, exec: { signal: new AbortController().signal },
    async worker(cycle) {
      attempts.push(cycle)
      if (cycle.phase === 'diagnose') return { outcome: 'completed', summary: '核实组件入口和断言', ...args.diagnosis }
      await writeFile(join(workspace, cycle.phase === 'green' ? 'nav.js' : cycle.check.testPath), cycle.phase)
      return { outcome: 'completed', summary: '完成' }
    },
    foreground: {
      async execute() {
        output = runs.shift()
        assert.notEqual(output, undefined)
        return { callId: String(proofs.length + 1), exitCode: output ? 1 : 0 }
      },
      outputText: () => output,
    },
    record(proof) { if (proof) proofs.push(proof) },
  }
  return { args, proofs, attempts }
}

test('混合验收中原有行为和资源首次通过，只有新交互需要红绿证据', async t => {
  const { args, attempts } = await setup(t, [regression, change, resource], ['', 'AssertionError: HISTORY_MISSING', '', ''])
  const item = await runCycles(args)
  assert.equal(item.outcome, 'completed')
  assert.deepEqual(attempts.map(a => a.phase), ['regression', 'red', 'green', 'resource'])
  requireCycles(args.task, 'task', item.cycles)
  assert.throws(() => requireCycles(args.task, 'task', item.cycles.slice(1)), /缺少/)
  assert.match(coverageReport({ ...args.task, cycles: item.cycles }, []), /本体新建/)
})
test('红灯重试带实际断言和调用编号，重复失败后转入只读诊断，不无限重派', async t => {
  const { args, attempts } = await setup(t, [change], ['AssertionError: OTHER', 'AssertionError: OTHER'])
  const item = await runCycles(args)
  assert.equal(item.outcome, 'failed')
  assert.equal(attempts[1].previous.callId, '1')
  assert.match(attempts[1].previous.detail, /OTHER/)
  assert.deepEqual(attempts.map(a => a.phase), ['red', 'red', 'diagnose'])
  assert.match(item.summary, /2\.5/)
})
test('命令没有运行测试或环境异常时不能获得红灯证据', async t => {
  for (const text of ['# tests 0\nAssertionError: HISTORY_MISSING', 'MODULE_NOT_FOUND\nAssertionError: HISTORY_MISSING']) {
    const { args } = await setup(t, [change], [text])
    args.task.automaticRepair = false
    assert.equal((await runCycles(args)).outcome, 'failed')
  }
})
test('已通过的目标必须核实覆盖，修订仅对本项生效并重新执行', async t => {
  const { args, attempts } = await setup(t, [change], ['', ''])
  args.diagnosis = { revision: { kind: 'regression', evidence: '原组件已提供此入口，测试通过点击校验列表可见' } }
  const result = await runCycles(args)
  assert.equal(result.outcome, 'completed')
  assert.deepEqual(attempts.map(a => a.phase), ['red', 'diagnose'])
  assert.equal(result.cycles[0].revision.kind, 'regression')
  assert.equal(result.cycles[0].verified.callId, '2')
  requireCycles(args.task, 'task', result.cycles)
})
test('不允许用工程命令冒充验收或把失败描述当作断言标记', () => {
  assert.throws(() => plan([{ ...change, kind: 'build' }]), /全局/)
  assert.throws(() => plan([{ ...change, redSignal: "断言失败：'应展开' 或 '应收起'" }]), /redSignal/)
})

test('测试名包含目标标记但真正断言不符时不能取证', async t => {
  const { args } = await setup(t, [change], ['测试 HISTORY_MISSING\nAssertionError: OTHER'])
  args.task.automaticRepair = false
  assert.equal((await runCycles(args)).failure.failure, '断言标记不匹配')
  assert.throws(() => plan([{ ...change, redSignal: 'ERR_ASSERTION' }]), /redSignal/)
  assert.throws(() => plan([{ ...change, testPath: 'scripts/build-local.sh' }]), /testPath/)
})

test('环境修复仅能写本单元批准的测试配置，随后重新取得红绿证据', async t => {
  for (const unauthorized of [false, true]) {
    const { args, attempts } = await setup(t, [change], ['MODULE_NOT_FOUND', 'AssertionError: HISTORY_MISSING', ''])
    const files = ['test.config.js', change.testPath]
    Object.assign(args.task.implementation, { paths: files, testRepairPaths: files })
    const worker = args.worker
    args.worker = async cycle => {
      if (cycle.phase !== 'environment') return worker(cycle)
      attempts.push(cycle)
      assert.deepEqual(cycle.repairPaths, ['test.config.js'])
      assert.match(cycle.previous.detail, /MODULE_NOT_FOUND/)
      await writeFile(join(args.workspace, unauthorized ? change.testPath : 'test.config.js'), '修正')
      return { outcome: 'completed', summary: '修正配置' }
    }
    const item = await runCycles(args)
    if (unauthorized) assert.match(item.summary, /批准的测试配置以外/)
    else {
      assert.deepEqual(attempts.map(c => c.phase), ['red', 'environment', 'green'])
      requireCycles(args.task, 'task', item.cycles)
    }
  }
})

test('有实质变更仍只自动修复两次，任务累计三轮修订后停止', async t => {
  const { args, attempts } = await setup(t, [change], Array(3).fill('AssertionError: OTHER'))
  args.task.codingRevisions = 3
  args.worker = async cycle => {
    attempts.push(cycle.phase)
    if (cycle.phase === 'diagnose') return { outcome: 'completed', summary: '已核实标记',
      revision: { kind: 'signal', redSignal: 'OTHER', evidence: '核对实际断言' } }
    await writeFile(join(args.workspace, change.testPath), String(attempts.length))
    return { outcome: 'completed', summary: '调整断言' }
  }
  assert.equal((await runCycles(args)).outcome, 'failed')
  assert.deepEqual(attempts, ['red', 'red', 'red', 'diagnose'])
  assert.equal(args.task.codingRevisions, 3)
})

test('修订标记后仍可修复实现，不能用首次错误证据代替重跑', async t => {
  const { args, attempts } = await setup(t, [change], [...Array(3).fill('AssertionError: OTHER'), 'AssertionError: OTHER', ''])
  args.diagnosis = { revision: { kind: 'signal', redSignal: 'OTHER', evidence: '实际测试在入口检查展开列表' } }
  const item = await runCycles(args)
  assert.deepEqual(attempts.map(c => c.phase), ['red', 'red', 'diagnose', 'green', 'green'])
  assert.equal(item.cycles[0].red.callId, '3')
  assert.equal(item.cycles[0].green.callId, '5')
  requireCycles(args.task, 'task', item.cycles)
})

test('首次通过但未测到目标时只补测试，再从红灯开始', async t => {
  const { args, attempts } = await setup(t, [change], ['', 'AssertionError: HISTORY_MISSING', ''])
  args.diagnosis = { revision: { kind: 'coverage', evidence: '用例未点击展开按钮，须通过公开入口验证' } }
  const item = await runCycles(args)
  assert.deepEqual(attempts.map(c => c.phase), ['red', 'diagnose', 'red', 'green'])
  assert.match(attempts[2].diagnosis, /未点击/)
  assert.equal(item.cycles[0].red.callId, '2')
  assert.equal(item.cycles[0].revision, undefined)
  requireCycles(args.task, 'task', item.cycles)
})

test('只修改工程计划保留验收证据，改变验收检查后拒绝复用', async t => {
  const { args } = await setup(t, [change, regression], ['AssertionError: HISTORY_MISSING', '', ''])
  const item = await runCycles(args)
  args.task.planDigest = '补批工程命令'
  requireCycles(args.task, 'task', item.cycles)
  args.task.implementation.checks[1].cwd = 'another'
  assert.throws(() => requireCycles(args.task, 'task', item.cycles), /缺少当前验收项/)
})
