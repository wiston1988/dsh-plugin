import { WorkflowError } from './store.js'

export const reverseFile = 'reverse-engineering.md'
export const reverseStages = new Set(['1.3', '1.5', '2.5'])
export const triageStates = ['ready-for-agent', 'needs-info', 'ready-for-human', 'wontfix']
export const reverseModes = ['light', 'focused', 'full']

// 旧任务保留原来的阶段索引、逆向清单及审批依据。
export function needsTriage(task) {
  return task.intakeVersion === 1 && task.index === 0 && task.triage?.state !== 'ready-for-agent'
}

export function triageTemplate(route) {
  return { category: !route ? '' : route === 'bugfix' ? 'bug' : 'enhancement',
    state: 'ready-for-agent', mode: 'light', existing: '', precedent: '', summary: '' }
}

export function focusedReport(task) {
  return Object.values(task.artifacts).flat().find(file => file.path.endsWith('/' + reverseFile))?.path
}

export const triageRule = [
  '只读分流。先沿用原请求、已有分流结论和补充答复。按词表规范名及别名查源码、测试和现有接口，核对有效 ADR、禁止事项及已有的 .out-of-scope/ 否决记录。资料缺失就继续，不预建词表。',
  'existing 写查找位置、行为差异和证据，缺陷记录症状、预期、复现线索和未验证项。precedent 写历史取舍及来源或检索范围。summary 写范围、成功标准和分流理由。保留用户指定路线，路线有冲突先澄清。',
  '只为阻止分流的缺口填 needs-info 和 question。历史否决需先展示依据，询问是否重议。已有实现且满足请求填 wontfix 和 disposition=implemented，明确不做填 rejected。需人工实施填 ready-for-human 并说明原因。不得自行关闭外部工单。',
  '可研发填 ready-for-agent，默认 light，不要求需求细节全部确定。跨模块调用或契约不清选 focused。仅明确要求系统盘点或接手陌生系统需建档才选 full。无需额外审批。',
].join('')

export function triageResult(input, required) {
  if (!['bug', 'enhancement'].includes(input?.category) || !triageStates.includes(input.state)) {
    throw new WorkflowError('请指定分流类别 bug 或 enhancement 及有效的分流状态。')
  }
  const { category, state } = input
  const result = { category, state, existing: required(input.existing, '已有实现查证', 1600),
    precedent: required(input.precedent, '历史决定查证', 1000), summary: required(input.summary, '分流结论', 1600) }
  if (state === 'ready-for-agent') {
    result.mode = input.mode ?? 'light'
    if (!reverseModes.includes(result.mode)) throw new WorkflowError('逆向模式须为 light、focused 或 full。')
  } else if (state === 'needs-info') {
    result.question = required(input.question, '分流待补问题', 1000)
  } else if (state === 'wontfix') {
    if (!['implemented', 'rejected'].includes(input.disposition)) throw new WorkflowError('请区分已有实现 implemented 和明确否决 rejected。')
    result.disposition = input.disposition
  }
  return result
}
