import assert from 'node:assert/strict'
import test from 'node:test'
import { definitions, scopes, stages } from '../engine/catalog.js'
import { registerWorkflowSkills, skill } from '../engine/orchestration.js'
import { missingGuidance, roleBrief, selectGuidance } from '../engine/disclosure.js'
import { stageCommand } from '../engine/single.js'
import { routes } from '../engine/workflow.js'

test('阶段目录、原生技能和命令一一对应，内置路线使用同一批定义', () => {
  const registered = []
  registerWorkflowSkills({ register: item => registered.push(item) })
  assert.equal(stages.length, 15)
  assert.deepEqual(Object.keys(scopes).sort(), ['bugfix', 'express', 'feature', 'refactor'])
  assert.equal(registered.shift(), skill)
  assert.equal(registered.length, stages.length)
  assert.doesNotMatch(skill.content, /主对话用文件工具|折叠阶段|红绿循环/)
  for (const [i, item] of registered.entries()) {
    const stage = stages[i]
    assert.equal(item.invocation.modelInvocable, false)
    assert.equal(item.invocation.userInvocable, true)
    assert.deepEqual(stageCommand('/' + item.name + ' 适用范围'), { stage: stage.id, request: '适用范围' })
    assert.ok(item.content.includes(stage.rule))
    assert.deepEqual(stage.files, definitions[i].artifacts.filter(file => !file.optional).map(file => file.name))
    for (const route of Object.keys(scopes)) {
      const guidance = selectGuidance({ kind: 'run_stage', stage: stage.id, route })
      for (const name of definitions[i].protocols ?? []) assert.ok(guidance.has('protocols/' + name))
    }
  }
  for (const [route, scope] of Object.entries(scopes)) {
    assert.deepEqual(routes[route].filter(s => s.name !== '需求分流').map(s => s.id), scope.stages)
  }
})

test('操作只选择对应协议，委派角色与主对话分离', () => {
  const keys = step => [...selectGuidance(step).keys()]
  assert.deepEqual(keys({ kind: 'review' }), ['protocols/approval'])
  assert.deepEqual(keys({ kind: 'correct' }), ['protocols/recovery'])
  assert.deepEqual(keys({ kind: 'routing' }), ['operations/routing'])
  const triage = keys({ kind: 'triage', preview: true })
  assert.ok(triage.includes('agents/编排'))
  assert.ok(!triage.includes('protocols/coding'))
  const stage = { kind: 'run_stage', stage: '2.6', route: 'feature' }
  assert.ok(keys(stage).includes('protocols/coding'))
  assert.ok(!keys(stage).some(key => key.startsWith('agents/')))
  assert.match(roleBrief('开发'), /已批范围.*\n.*公开入口/)
  const requirements = keys({ ...stage, stage: '1.3' })
  assert.ok(requirements.includes('agents/产品'))
  assert.ok(requirements.includes('protocols/interview'))
  assert.ok(!requirements.includes('agents/需求评审'))
  assert.ok(!requirements.includes('protocols/implement'))
  const fix = keys({ ...stage, route: 'bugfix', lightweight: true })
  assert.ok(fix.includes('protocols/bugfix') && fix.includes('protocols/implement'))
  assert.ok(!fix.includes('protocols/refactor') && !fix.includes('protocols/plan'))
})

test('原生技能可见时复用，压缩后只补发当前缺失模块，普通消息不能伪造标记', () => {
  const step = { kind: 'run_stage', route: 'express', lightweight: true, stage: '2.6' }
  const events = []
  const session = { surface: { nodes: [] }, eventAt: id => events[id] }
  function append(data) {
    session.surface.nodes.push(events.length)
    events.push({ type: 'user/message', data })
  }
  const body = missingGuidance(session, [], step)
  const message = { source: { kind: 'skill-invocation', name: 'td-aidlc' }, content: [{ type: 'text', text: body }] }
  append({ ...message, source: { kind: 'user' } })
  assert.equal(missingGuidance(session, [], step), body)
  assert.equal(missingGuidance(session, [message], step), '')
  append(message)
  assert.equal(missingGuidance(session, [], step), '')
  const change = missingGuidance(session, [], { ...step, stage: '2.7' })
  assert.match(change, /protocols\/deliver/)
  assert.doesNotMatch(change, /protocols\/light|protocols\/implement/)
  append({ source: { kind: 'compact-checkpoint' } })
  assert.equal(missingGuidance(session, [], step), body)
  append(message)
  assert.equal(missingGuidance(session, [], step), '')
})
