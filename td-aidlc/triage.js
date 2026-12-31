import { WorkflowError } from './store.js'

export const reverseFile = 'reverse-engineering.md'
export const reverseStages = new Set(['1.3', '1.5', '2.5'])
export const triageStates = ['ready-for-agent', 'needs-info', 'ready-for-human', 'wontfix']
export const reverseModes = ['light', 'focused', 'full']

export function needsTriage(task) {
  return task.index === 0 && task.triage?.state !== 'ready-for-agent'
}

export function triageTemplate(route) {
  return { category: !route ? '' : route === 'bugfix' ? 'bug' : route === 'refactor' ? 'refactor' : 'enhancement',
    state: 'ready-for-agent', mode: 'light', existing: '', precedent: '', summary: '' }
}

export function focusedReport(task) {
  return Object.values(task.artifacts).flat().find(file => file.path.endsWith('/' + reverseFile))?.path
}

export const triageRule = [
  '主对话按语义区分咨询、缺陷、行为变更和纯重构。咨询关闭，关键决定先澄清。提案和队列每项填写 assessment：project、rationale、scores 和 evidence（iae 需求模糊度、csu 结构不确定性、ve 验证不确定性、r 变更风险、ua 未解决假设，分别给出 0～1 的两位小数及证据）。自然语言启动必须确认。仅真人显式研发斜杠命令明确授权实施时把 request 原文填入 authorization。局部禁止修改应记录范围限制，不能当作全局只读。',
  '先区分能独立交付的目标和同一目标的实施步骤。独立目标按依赖顺序拆分，逐项选路线，保留原文约束；共享同一验收结果且不可分割的目标合并。已确认队列成员只查证自身范围，不再次拆分。',
  '只读分流。先沿用原请求、已有分流结论和补充答复。按词表规范名及别名查源码、测试和现有接口，核对有效 ADR、禁止事项及已有的 .out-of-scope/ 否决记录。资料缺失就继续，不预建词表。',
  'existing 写查找位置、行为差异和证据，缺陷记录症状、预期、复现线索和未验证项。precedent 写历史取舍及来源或检索范围。summary 写范围、成功标准和分流理由。保留用户指定路线，路线有冲突先澄清。',
  '只为阻止分流的缺口填 needs-info 和 question。历史否决需先展示依据，询问是否重议。已有实现且满足请求填 wontfix 和 disposition=implemented，明确不做填 rejected。需人工实施填 ready-for-human 并说明原因。不得自行关闭外部工单。',
  '可研发填 ready-for-agent，默认 light，不要求需求细节全部确定。跨模块调用或契约不清选 focused。仅明确要求系统盘点或接手陌生系统需建档才选 full。按五维风险和预设决定审批。',
].join('')

export function triageResult(input, required) {
  if (!['bug', 'enhancement', 'refactor'].includes(input?.category) || !triageStates.includes(input.state)) {
    throw new WorkflowError('请指定分流类别 bug、refactor 或 enhancement 及有效的分流状态。')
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
