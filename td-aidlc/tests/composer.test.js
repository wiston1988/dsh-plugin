import { outputs, obligationsFor, checkEvidence, fulfillmentDocument } from '../engine/stage-inputs.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFileSync, mkdtempSync, rmSync, symlinkSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assess, compose, core, applyRevision, recoverPlan, revisePlan, savePreset, loadPresets } from '../engine/composer.js'
import { assessment } from './fixtures.js'

function risk(scores = {}, extra = {}) {
  const input = assessment('express')
  return { ...input, scores: { ...input.scores, ...scores }, ...extra }
}

test('五维按原权重取整，单项高风险独立于综合分，拒绝缺失证据和越界分数', () => {
  const high = risk({ iae: .2, csu: .2, ve: .2, r: .8, ua: .2 })
  assert.equal(assess(high).total, 29)
  const plan = compose('express', high)
  assert.equal(plan.manual, true)
  assert.ok(plan.stages.includes('1.3'))
  assert.deepEqual(plan.gates, { '1.3': true, '2.5': true, '2.7': true })
  for (const score of [-1, .699, 1.01, null, NaN]) assert.throws(() => assess(risk({ r: score })), /评分/)
  assert.throws(() => assess(risk({}, { evidence: {} })), /证据/)
  assert.throws(() => compose('feature', risk({}, { critical: true })), /澄清/)
  for (const key of ['iae', 'ua']) assert.ok(assess(risk({ [key]: .7 })).gates['1.3'])
  const combined = assess(risk({ csu: .7, ve: .7 }))
  assert.ok(combined.mandatory.includes('1.1'))
  assert.deepEqual(combined.gates, { '1.3': false, '2.5': true, '2.7': true })
  assert.ok(!assess(risk({ csu: .7 }, { project: 'greenfield' })).mandatory.includes('1.1'))
})

test('风险分段在 40、60 边界切换，预设和执行深度独立校验', () => {
  for (const total of [40, 41, 60, 61]) {
    const scores = Object.fromEntries(['iae','csu','ve','r','ua'].map(key => [key, total / 100]))
    const plan = compose('bugfix', risk(scores), { named: 'bugfix' })
    assert.equal(plan.manual, total > 40)
    assert.equal(plan.gates['2.5'], total > 40)
    assert.equal(plan.gates['2.7'], total > 60)
  }
  assert.equal(compose('express', risk({}, { depth: 'standard' })).custom, true)
  assert.equal(compose('refactor', risk()).depth, 'minimal')
  assert.throws(() => compose('refactor', risk({}, { project: 'greenfield' })), /新项目/)
})

test('差异一项可以复用，强制阶段、用户约束、依赖和执行深度不可折叠', () => {
  assert.deepEqual(compose('express', risk({}, { add: ['1.3'] })).folded, ['1.3'])
  const explicit = compose('express', risk({}, { required: ['1.3'] }))
  assert.ok(explicit.custom && explicit.stages.includes('1.3'))
  const plan = compose('express', risk({}, { add: ['2.3'] }))
  assert.deepEqual(plan.stages, ['1.3','2.2','2.3',...core])
  assert.throws(() => compose('express', risk({}, { skip: ['2.2'], add: ['2.3'] })), /依赖/)
  assert.throws(() => compose('express', risk({}, { skip: ['2.5'] })), /强制/)
  assert.throws(() => compose('express', risk({ iae: .7 }, { skip: ['1.3'] })), /强制/)
})

test('项目预设只保存阶段、路线和深度，拒绝目录穿越、符号链接和重名', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-preset-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const plan = compose('express', risk({}, { add: ['2.1'] }))
  savePreset(root, 'local-api', plan)
  assert.throws(() => savePreset(root, 'local-api', plan), /EEXIST/)
  assert.throws(() => savePreset(root, '../x', plan), /预设名称/)
  const presets = loadPresets(root)
  assert.deepEqual(Object.keys(presets[0]).sort(), ['depth','name','route','stages'])
  const reused = compose('express', risk({ ve: .7 }), { presets, named: 'local-api' })
  assert.ok(reused.gates['2.7'] && reused.manual)
  assert.equal(compose('express', risk({}, { add: ['2.1'] }), { presets }).name, 'local-api')
  mkdirSync(join(root, 'other'))
  symlinkSync(root, join(root, 'other', 'aidlc'))
  assert.throws(() => loadPresets(join(root,'other')), /符号链接/)
})

test('定向补做契约复核功能设计和编码计划，保留不相关的已完成产物', () => {
  const plan = compose('refactor', risk({}, { add: ['2.2'], custom: true }))
  const task = { route: 'refactor', plan, index: plan.stages.indexOf('2.6'), implementation: {},
    artifacts: { '1.1': ['扫描'], '1.3': ['需求'], '2.1': ['设计'], '2.2': ['性能'], '2.5': ['计划'] } }
  assert.throws(() => revisePlan(task,risk({}, { skip: ['1.1'] })), /已经完成/)
  assert.throws(() => revisePlan(task, risk({}, { add: ['1.7'] })), /已越过/)
  const revision = recoverPlan(task, 'dependency')
  assert.deepEqual(revision.reopen, ['1.7','2.1','2.5','2.6'])
  applyRevision(task, revision)
  assert.equal(task.plan.stages[task.index], '1.7')
  assert.deepEqual(task.retained, ['2.2'])
  assert.deepEqual(task.artifacts, { '1.1': ['扫描'], '1.3': ['需求'], '2.2': ['性能'] })
  assert.equal(task.implementation, undefined)
})

test('已跳过的前置阶段在风险升级后需要实际补做，用户明确排除的阶段不可折叠', () => {
  const plan = compose('feature', risk())
  const task = { route: 'feature', plan, index: plan.stages.indexOf('2.6'), artifacts: {},
    history: [{ type: '阶段完成', stage: '1.1', skipped: true }] }
  assert.throws(() => revisePlan(task, risk({ csu: .8 })), /已越过/)
  const revision = recoverPlan(task, 'risk')
  assert.ok(!revision.reopen.includes('1.1'))
  assert.ok(revision.reopen.includes('1.3'))
  assert.ok(revision.reopen.includes('2.5'))
  assert.ok(!compose('refactor', risk({}, { excluded: ['2.1'] })).stages.includes('2.1'))
  assert.throws(() => compose('express', risk({ r: .8 }, { excluded: ['1.3'] })), /强制/)
})

test('高分不强行执行原型和基础设施，指定预设必须显示裁剪项', () => {
  const applicability = ['1.4','2.4'].map(stage => ({ stage, applies: false, reason: '只更新原有服务的规则' }))
  const plan = compose('feature', risk({ r: .9, iae: .8 }, { applicability }), { named: 'feature' })
  assert.deepEqual(plan.trimmed, ['1.4','2.4'])
  assert.ok(plan.manual)
  assert.ok(plan.stages.includes('1.3'))
  assert.throws(() => compose('feature', risk({}, { applicability: [...applicability, applicability[0]] })), /唯一/)
})

test('折叠逐项核对归属、首次消费、必选和提交内容', () => {
  const contract = { from: '1.7', into: '2.1', obligations: outputs['1.7'], reason: '只增加一个兼容字段' }
  const plan = compose('feature', risk({}, { fold: [contract] }))
  assert.ok(!plan.stages.includes('1.7'))
  assert.throws(() => compose('feature', risk({}, { fold: [{ ...contract, into: '2.5' }] })), /已被使用/)
  assert.throws(() => compose('feature', risk({}, { fold: [{ ...contract, obligations: ['异常行为'] }] })), /缺少产出/)
  assert.throws(() => compose('feature', risk({}, { fold: [contract,contract] })), /重复承接/)
  assert.throws(() => compose('feature', risk({}, { required: ['1.7'], fold: [contract] })), /强制/)
  assert.throws(() => compose('feature', risk({ r: .8 }, { fold: [{ from: '1.3', into: '1.1',
    obligations: outputs['1.3'], reason: '需求已知' }] })), /强制/)
  assert.throws(() => compose('feature', risk({}, { fold: [contract, {
    from: '2.1', into: '1.7', obligations: outputs['2.1'], reason: '循环' }] })), /循环/)
  const details = ['增加字段 remark','旧请求可省略','超长返回 400']
  const entries = obligationsFor(plan,'2.1').map((row,i) => ({ ...row, detail: details[i] }))
  assert.throws(() => fulfillmentDocument(plan,'2.1',entries,[],details[0]), /实际内容/)
  assert.match(fulfillmentDocument(plan,'2.1',entries,[],details.join('，')).content, /超长返回 400/)
})

test('有效证据可提供前置输入，内容失效时可复核或定向补做', t => {
  const workspace = mkdtempSync(join(tmpdir(), 'dsh-evidence-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  const file = join(workspace, 'order.test.js')
  writeFileSync(file, '订单接口验收条件')
  const row = { from: '1.3', path: 'order.test.js', scope: '订单查询', reason: '覆盖订单状态筛选', obligations: outputs['1.3'] }
  const build = item => compose('express', risk({}, { add: ['2.1'], reuse: [item] }), { workspace })
  const plan = build(row)
  assert.deepEqual(plan.stages,['2.1',...core])
  checkEvidence(workspace, plan)
  symlinkSync(file, join(workspace, 'link'))
  for (const path of ['../file','link','missing']) assert.throws(() => build({ ...row, path }), /证据/)
  writeFileSync(file, '新验收条件')
  assert.throws(() => checkEvidence(workspace, plan), /变化/)
  const task = { route: 'express', index: 2, plan }
  assert.throws(() => revisePlan(task,plan.assessment,workspace), /变化/)
  const revision = recoverPlan(task,'evidence',workspace,[])
  assert.deepEqual(revision.reopen,['1.3','2.1','2.5','2.6'])
  assert.ok(!revision.plan.reuse)
  const refreshed = recoverPlan(task,'evidence',workspace,[{ ...row, reason: '按新用例复核' }])
  checkEvidence(workspace, refreshed.plan)
  assert.deepEqual(refreshed.reopen,['2.1','2.5','2.6'])
})

test('格式错误的项目预设独立报告，健康的多行预设仍可复用', t => {
  const workspace = mkdtempSync(join(tmpdir(), 'dsh-preset-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  const dir = join(workspace,'aidlc','scopes')
  mkdirSync(dir,{ recursive: true })
  const fence = String.fromCharCode(96).repeat(3)
  writeFileSync(join(dir,'broken.md'),fence + 'json\n{\n' + fence)
  writeFileSync(join(dir,'good.md'),fence + 'json\n' + JSON.stringify({ route: 'express', stages: core, depth: 'minimal' }, null, 2) + '\n' + fence)
  const errors = [], logs = []
  const presets = loadPresets(workspace, errors, { warn: (...args) => logs.push(args) })
  assert.deepEqual(presets.map(row => row.name),['good'])
  assert.equal(errors[0].name,'broken')
  assert.match(logs[0][1],/SyntaxError/)
  assert.throws(() => compose('express',risk(),{ presets, named: 'broken' }), /无效/)
})
