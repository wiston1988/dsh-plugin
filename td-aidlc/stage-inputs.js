import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { resolve, win32 } from 'node:path'
import { digest, WorkflowError } from './store.js'

// 每个阶段的最小业务产出。可拆给不同承接阶段，或由已有证据逐项提供。
export const outputs = {
  '1.1': ['现状与依赖'], '1.2': ['团队实践'], '1.3': ['需求边界','验收条件'],
  '1.4': ['交互说明'], '1.5': ['组件职责','数据归属'], '1.6': ['单元与依赖'],
  '1.7': ['接口字段定义','向后兼容性','异常行为'], '2.1': ['业务规则','验收映射'],
  '2.2': ['非功能目标'], '2.3': ['非功能方案','验证方法'], '2.4': ['资源与环境'],
  '2.5': ['实施范围','验证计划'], '2.6': ['实施结果'], '2.7': ['验证结果'], '3.1': ['发布计划'],
}
const stages = Object.keys(outputs)
export const core = ['2.5','2.6','2.7']
export const ids = stages
const producers = Object.fromEntries(stages.flatMap(id => outputs[id].map(name => [name,id])))
const consumes = {
  '1.4': ['需求边界'], '1.5': ['需求边界'], '1.6': ['需求边界','验收条件'], '1.7': ['需求边界'],
  '2.1': ['需求边界','验收条件'], '2.2': ['需求边界'], '2.3': ['非功能目标'], '2.4': ['需求边界'],
  '2.6': ['实施范围','验证计划'], '2.7': ['实施结果'], '3.1': ['验证结果'],
}
export const dependencies = Object.fromEntries(Object.entries(consumes).map(([id, names]) =>
  [id, [...new Set(names.map(name => producers[name]))]]))

// 即使消费者不要求单独的上游阶段，也不能把已有的必要工作推迟到使用之后。
const firstUse = {
  '1.1': ['1.3','1.5','2.1','2.5'], '1.2': ['2.7'], '1.3': ['2.5'], '1.4': ['2.1','2.5'],
  '1.5': ['1.6','1.7','2.1','2.5'], '1.6': ['1.7','2.1','2.5'], '1.7': ['2.1','2.5'],
  '2.1': ['2.5'], '2.2': ['2.5'], '2.3': ['2.4','2.5'], '2.4': ['2.5'],
}
export function inputsFor(stage) {
  return [...new Set([...(dependencies[stage] ?? []),
    ...Object.keys(firstUse).filter(id => firstUse[id].includes(stage))])]
}
const fail = message => { throw new WorkflowError(message) }
const filled = s => typeof s === 'string' && s.trim() && s.length <= 1600
export const arrayOf = items => ({ type: 'array', items })
export function inputSchema(spec, string) {
  const stage = { type: 'string', enum: stages }
  const common = { from: stage, reason: string, obligations: arrayOf(string) }
  return {
    applicability: arrayOf(spec({ stage, applies: { type: 'boolean' }, reason: string }, ['stage','applies','reason'])),
    fold: arrayOf(spec({ ...common, into: stage }, ['from','into','reason','obligations'])),
    reuse: arrayOf(spec({ ...common, path: string, scope: string }, ['from','path','scope','reason','obligations'])),
  }
}

export function applicability(input) {
  const decisions = new Map()
  if (!Array.isArray(input.applicability ?? [])) fail('阶段适用性须为数组。')
  for (const row of input.applicability ?? []) {
    if (!stages.includes(row?.stage) || core.includes(row.stage) || decisions.has(row.stage) ||
        typeof row.applies !== 'boolean' || !filled(row.reason)) fail('请为每个动态阶段提供唯一的适用性决定和理由。')
    decisions.set(row.stage, row)
  }
  return decisions
}

function fingerprint(workspace, path) {
  if (!workspace || !filled(path) || win32.isAbsolute(path) || /[\\\x00-\x1f]/u.test(path) ||
      path.split('/').some(part => ['', '.', '..', '.git'].includes(part)) || path.endsWith('aidlc-state.md')) {
    fail('复用证据须指向工作区内的相对文件路径。')
  }
  const target = resolve(realpathSync(workspace), path)
  if (path.includes(':')) fail('复用证据不支持设备路径或数据流。')
  const info = lstatSync(target, { throwIfNoEntry: false })
  if (!info?.isFile() || realpathSync(target) !== target || !info.size || info.size > 8 * 1024 * 1024) {
    fail('复用证据须是工作区内有效的普通文件，不能经过符号链接：' + path)
  }
  return digest(readFileSync(target))
}
export function bindEvidence(workspace, input) {
  if (!Array.isArray(input.reuse ?? [])) fail('复用证据须为数组。')
  return (input.reuse ?? []).map(row => {
    if (!filled(row?.scope)) fail('复用证据缺少适用范围。')
    return { ...row, sha256: fingerprint(workspace, row.path) }
  })
}
export function checkEvidence(workspace, plan) {
  for (const row of plan.reuse ?? []) {
    if (fingerprint(workspace, row.path) !== row.sha256) fail('复用证据已变化，请复核证据或补做 ' + row.from + '：' + row.path)
  }
}

export function validateInputs(plan, mandatory = core) {
  const { stages: selected, fold = [], reuse = [] } = plan
  if (!Array.isArray(fold) || !Array.isArray(reuse)) fail('折叠和复用须为数组。')
  const covered = new Map()
  for (const row of [...fold,...reuse]) {
    if (!stages.includes(row?.from) || selected.includes(row.from) || mandatory.includes(row.from) || plan.gates?.[row.from] ||
        !filled(row.reason) || !Array.isArray(row.obligations) || !row.obligations.length) {
      fail('折叠或复用须说明非必选、未执行阶段的产出及理由。')
    }
    const seen = covered.get(row.from) ?? new Set()
    for (const name of row.obligations) {
      if (!outputs[row.from].includes(name) || seen.has(name)) fail('产出无效或重复承接：' + name)
      seen.add(name)
    }
    covered.set(row.from, seen)
  }
  for (const [id, names] of covered) {
    const missing = outputs[id].filter(name => !names.has(name))
    if (missing.length) fail('缺少产出去向：' + missing.join('、'))
  }
  for (const row of fold) {
    if (!selected.includes(row.into)) fail('承接阶段必须执行，不能循环折叠。')
    const earlier = selected.find(id => id < row.into && inputsFor(id).includes(row.from))
    if (earlier) fail(row.from + ' 的产出在 ' + earlier + ' 已被使用，不能延后至 ' + row.into)
    if (row.from === '3.1' && row.into !== '2.7') fail('发布准备须依据实际测试结果，只能由 2.7 承接。')
  }
  for (const row of reuse) {
    if (!filled(row.scope) || !filled(row.path) || !/^[a-f0-9]{64}$/.test(row.sha256)) fail('复用证据缺少路径、范围或内容摘要。')
  }
  for (const id of selected) for (const dep of dependencies[id] ?? []) {
    if (!selected.includes(dep) && !covered.has(dep)) fail(id + ' 缺少上游依赖 ' + dep)
  }
}
export function obligationsFor(plan, stage) {
  return (plan.fold ?? []).filter(row => row.into === stage).flatMap(row =>
    row.obligations.map(output => ({ from: row.from, output, detail: '' })))
}

// 逐项绑定提交正文中的实际内容，留入冻结产物供后续复核。
export function fulfillmentDocument(plan, stage, entries, docs, summary) {
  const expected = obligationsFor(plan, stage)
  if (!expected.length) return
  if (!Array.isArray(entries) || entries.length !== expected.length) fail('请逐项提交承接产出 fulfillments。')
  const material = [summary, ...docs.map(doc => doc.content)]
  const lines = expected.map(({ from, output }) => {
    const quote = entries.find(item => item?.from === from && item.output === output)?.detail
    const detail = typeof quote === 'string' && quote.trim()
    if (!filled(detail) || detail === output || !material.some(text => text?.includes(detail))) {
      fail('承接产出须引用本阶段产物或提交摘要中对应的实际内容：' + output)
    }
    return '## ' + from + ' ' + output + '\n\n' + detail
  })
  return { name: '承接产出.md', content: ['# 阶段折叠核验', ...lines].join('\n\n') + '\n' }
}
