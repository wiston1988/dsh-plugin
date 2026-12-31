import assert from 'node:assert/strict'
import test from 'node:test'
import { assignment, definitions, depths, personas, scopes, stages, validateAssignment } from '../engine/catalog.js'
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
  assert.match(roleBrief('developer', '2.6', 'minimal'), /已批范围[\s\S]*公开入口/)
  const requirements = keys({ ...stage, stage: '1.3' })
  assert.ok(requirements.includes('agents/产品'))
  assert.ok(requirements.includes('protocols/interview'))
  assert.ok(!requirements.includes('agents/产品负责人'))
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
  assert.match(body, /td-guide conductor [a-f0-9]+ -->/)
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

test('十四个专业角色覆盖十五个阶段，知识专题逐档继承并校验分工', () => {
  assert.deepEqual([...personas.keys()].sort(), ['architect', 'architecture-reviewer', 'compliance', 'composer',
    'delivery', 'design', 'developer', 'devsecops', 'operations', 'pipeline-deploy', 'platform', 'product', 'product-lead', 'quality'])
  for (const stage of definitions) {
    assert.throws(() => validateAssignment({ ...stage, lead: 'unknown' }), /阶段分工/)
    assert.throws(() => validateAssignment({ ...stage, support: [stage.lead] }), /阶段分工/)
    for (const [role, levels] of Object.entries(stage.knowledge)) {
      let previous = ''
      for (const depth of depths) {
        const brief = roleBrief(role, stage.id, depth)
        assert.ok(brief.startsWith(previous))
        if (levels[depth].length) assert.ok(brief.length > previous.length)
        previous = brief
      }
      const duplicate = { ...levels, standard: ['same'], comprehensive: ['same'] }
      assert.throws(() => validateAssignment({ ...stage, knowledge: { ...stage.knowledge, [role]: duplicate } }), /专题无效/)
    }
    assert.equal(assignment(stage.id, 'express').reviewer, null)
    const review = assignment(stage.id, 'bugfix').reviewer
    if (review) {
      assert.equal(review.type, 'advisory')
      assert.equal(review.maxIterations, 1)
    }
  }
  assert.equal(assignment('1.3', 'feature').reviewer.role, 'product-lead')
  assert.equal(assignment('2.6', 'feature').reviewer.role, 'architecture-reviewer')
  assert.ok(assignment('2.2', 'feature').support.includes('compliance'))
})

test('内联多角色先取团队指南，再按本阶段深度提供内置专题', () => {
  const team = ['shared', 'compliance', 'architecture-reviewer'].map(role => ({ id: role, role, text: role }))
  const step = { kind: 'run_stage', stage: '2.2', route: 'feature', depth: 'standard', team }
  const keys = [...selectGuidance(step).keys()]
  assert.ok(keys.includes('agents/合规专家'))
  assert.ok(keys.includes('team/compliance'))
  assert.ok(keys.indexOf('team/compliance') < keys.findIndex(key => key.startsWith('knowledge/')))
  assert.ok(!keys.includes('team/architecture-reviewer'))
  assert.ok(keys.includes('knowledge/compliance/inventory'))
  assert.ok(keys.includes('knowledge/compliance/controls'))
  assert.ok(!keys.includes('knowledge/compliance/audit'))
  assert.ok(selectGuidance({ ...step, depth: 'comprehensive' }).has('knowledge/compliance/audit'))
})
