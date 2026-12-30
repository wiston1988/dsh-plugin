import assert from 'node:assert/strict'
import test from 'node:test'
import { checkGlossaryChange } from '../domain-knowledge.js'
import { decisionGraph, interviewIssues, questionDenial } from '../requirements-interview.js'

function graph(...rows) {
  return decisionGraph('## 澄清记录\n' + rows.join('\n'), 2)
}

function question(id, round, parents, answer = '', basis = '') {
  return ['### ' + id + ' 如何处理？', '轮次：' + round, '依赖：' + parents, '建议及理由：沿用现有约定。',
    '状态：' + (answer ? '已确认' : '待确认'), '前置指纹：' + basis, '[Answer]: ' + answer].join('\n')
}

test('决策图拒绝缺字段、重复字段、无效依赖、自环和跨题循环', () => {
  const root = question('Q1', 1, '无', '是')
  for (const [input, expected] of [
    [root.replace('状态：已确认', ''), /状态/],
    [root + '\n状态：已确认', /重复填写/],
    [root.replace('轮次：1', '轮次：0'), /正整数/],
    [question('Q1', 1, 'Q99'), /不存在/],
    [question('Q1', 1, 'Q1'), /循环/],
    [question('Q1', 1, 'Q2') + '\n' + question('Q2', 2, 'Q1'), /循环/],
    [question('Q1', 1, 'Q2 允许时'), /生效条件/],
  ]) {
    const result = graph(input)
    assert.match(interviewIssues(result).join(), expected)
    assert.deepEqual(result.result.ready, [])
  }
})

test('多前置全部确认才解锁，改口沿多层依赖传递，独立决定保持有效', () => {
  const a = question('Q1', 1, '无', '支持部分取消')
  const b = question('Q2', 1, '无', '允许退券')
  const c = question('Q3', 2, 'Q1、Q2')
  const d = question('Q4', 3, 'Q3')
  const first = graph(a, question('Q2', 1, '无'), c, d)
  assert.deepEqual(first.result.ready, ['Q2'])
  assert.deepEqual(first.result.blocked, ['Q3', 'Q4'])
  const second = graph(a, b, c, d)
  assert.deepEqual(second.result.ready, ['Q3'])
  const resolved = question('Q3', 2, 'Q1、Q2', '按金额分摊', second.result.basis.Q3) + '\n关联需求：FR1'
  const third = graph(a, b, resolved, d)
  assert.deepEqual(third.result.ready, ['Q4'])
  const last = question('Q4', 3, 'Q3', '尾差归最后一项', third.result.basis.Q4)
  assert.deepEqual(interviewIssues(graph(a, b, resolved, last)), [])
  const changed = graph(a.replace('支持部分取消', '仅整单取消'), b, resolved, last)
  assert.deepEqual(changed.result.confirmed, ['Q1', 'Q2'])
  assert.deepEqual(changed.result.recheck, ['Q3', 'Q4'])
  assert.deepEqual(changed.result.affected, [{ id: 'Q3', 关联需求: 'FR1' }])
  assert.equal(changed.result.basis.Q4, undefined)
  const pruned = resolved.replace('已确认', '已失效').replace(second.result.basis.Q3, changed.result.basis.Q3) + '\n失效依据：只允许整单取消'
  const branch = graph(a.replace('支持部分取消', '仅整单取消'), b, pruned, d)
  assert.deepEqual(branch.result.obsolete, ['Q3'])
  assert.deepEqual(branch.result.ready, [])
  assert.deepEqual(branch.result.recheck, ['Q4'])
})

test('等待和跳过保留未决，不重复发问，同轮依赖禁止提问或确认', () => {
  const a = question('Q1', 1, '无', '是')
  const b = question('Q2', 1, 'Q1')
  const pending = graph(a, b)
  assert.deepEqual(pending.result.ready, [])
  assert.match(questionDenial(pending, [{ id: 'Q2' }]), /晚于/)
  assert.deepEqual(graph(a, question('Q2', 1, 'Q1', '是', pending.result.basis.Q2)).result.recheck, ['Q2'])
  for (const status of ['等待答复', '已跳过']) {
    const item = graph(a, question('Q2', 2, 'Q1').replace('待确认', status))
    assert.deepEqual(item.result.waiting, ['Q2'])
    assert.deepEqual(item.result.ready, [])
    assert.match(interviewIssues(item).join(), /Q2 仍未解决/)
  }
})

test('词表按上下文区分同名词，同一上下文阻止规范名和别名冲突，允许修正历史冲突', () => {
  const original = '## 订单上下文\n**订单状态**：订单的履约阶段。\n避免使用：状态、进度。\n'
  assert.throws(() => checkGlossaryChange(original, original + '**订单状态**：另一含义。'), /同名词/)
  const conflict = original + '**进度**：其他业务进度。'
  assert.throws(() => checkGlossaryChange(original, conflict), /进度/)
  assert.doesNotThrow(() => checkGlossaryChange(conflict, original))
  assert.doesNotThrow(() => checkGlossaryChange(original, original + '## 项目上下文\n**进度**：已完成的工作量占比。'))
})

test('条件分支先核对适用性再提问，前置改口后旧条件不再就绪', () => {
  const first = question('Q1', 1, '无', '支持部分取消')
  const child = question('Q2', 2, 'Q1') + '\n生效条件：支持部分取消'
  const pending = graph(first, child)
  assert.deepEqual(pending.result.recheck, ['Q2'])
  const checked = child.replace('前置指纹：', '前置指纹：' + pending.result.basis.Q2)
  assert.deepEqual(graph(first, checked).result.ready, ['Q2'])
  const changed = graph(first.replace('支持部分取消', '仅整单取消'), checked)
  assert.deepEqual(changed.result.ready, [])
  assert.deepEqual(changed.result.recheck, ['Q2'])
})
