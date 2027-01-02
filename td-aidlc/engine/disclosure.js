import { engineeringGuidance } from './engineering.js'
import { skipDesignSummary } from './construction-mode.js'
import { readdirSync, readFileSync } from 'node:fs'
import { renderGuidance } from './guidance-session.js'
import { assignment, definitions, depths, personas, scopes, stageById } from './catalog.js'

const modules = new Map()
function read(name) {
  if (!/^[a-z-]+(?:\/[a-z-]+){0,2}$/.test(name)) throw new Error('指引名称无效 ' + name)
  if (!modules.has(name)) {
    const path = name.startsWith('skills/') ? '../skills/td-aidlc/' + name.slice(7) : '../methodology/' + name
    const body = readFileSync(new URL(path + '.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
    if (!body) throw new Error('指引为空 ' + name)
    modules.set(name, body)
  }
  return modules.get(name)
}
export function workflowReference() {
  return read('skills/tables')
}

const extraTopics = {
  composer: ['risk', 'composition'], product: ['elicitation'], architect: ['boundary', 'dependency'],
  developer: ['scan'],
}

const roleTopics = new Map([...personas.keys()].map(id => [id,
  readdirSync(new URL('../methodology/knowledge/' + id + '/', import.meta.url))
    .filter(file => file.endsWith('.md')).sort().map(file => file.slice(0, -3))]))

function addRole(modules, id, stage, depth, team) {
  const role = personas.get(id)
  if (!role) throw new Error('没有找到角色指引 ' + id)
  modules.set('agents/' + role.name, role.body)
  for (const entry of team ?? []) {
    if (entry.role === 'shared' || entry.role === id) modules.set('team/' + entry.id, entry.text)
  }
  const levels = stageById.get(stage)?.knowledge[id]
  // 精简档仅排除其他阶段的专属知识。两种完整档共用同一份目录。
  const local = levels ? depths.flatMap(d => levels[d]) : extraTopics[id] ?? []
  const topics = depth === 'minimal' ? local : roleTopics.get(id)
  modules.set('protocols/shared', read('protocols/shared'))
  for (const topic of topics) {
    const key = 'knowledge/' + id + '/' + topic
    modules.set(key, read(key))
  }
}

const risks = {
  security: /安全|越权|鉴权|权限|租户|敏感|身份|凭据|密钥|令牌|auth|permission|tenant|token|security/iu,
  consistency: /一致性|并发|事务|迁移|幂等|重复提交|重试|资金|退款|余额|库存|数据库|表结构|transaction|migration|\.sql\b/iu,
  compatibility: /兼容|契约|旧版|存量|历史数据|迁移|回滚|接口变更|字段变更|schema|contract|compatib|migration/iu,
}

export function riskTopics(task, evidence) {
  const decisions = new Map()
  for (const item of task.history ?? []) {
    if (item.type === '回退阶段') {
      for (const stage of decisions.keys()) if (stage >= item.stage) decisions.delete(stage)
    } else if (item.type === '生成前摘要确认' && item.approval === '确认生成') {
      decisions.set(item.stage, item.points)
    } else if (item.type === '请求摘要确认' || item.type === '要求修改') decisions.delete(item.stage)
  }
  const text = JSON.stringify([task.request, task.triage, task.risk, task.plan?.assessment?.evidence, [...decisions.values()],
    task.implementation?.scope, task.implementation?.paths, task.implementation?.unitPaths, task.units?.map(u => u.acceptance), evidence])
  return Object.keys(risks).filter(key => risks[key].test(text))
}

function addRisks(modules, topics = []) {
  for (const topic of topics) {
    if (!Object.hasOwn(risks, topic)) continue
    const key = 'knowledge/risk/' + topic
    modules.set(key, read(key))
  }
}

export function roleBrief(id, stage, depth, team, topics) {
  const modules = new Map()
  addRole(modules, id, stage, depth, team)
  addRisks(modules, topics)
  return [...modules.values()].join('\n\n')
}
for (const id of roleTopics.keys()) roleBrief(id)
for (const stage of definitions) {
  for (const id of Object.keys(stage.knowledge)) roleBrief(id, stage.id, 'minimal')
  for (const protocol of stage.protocols ?? []) read('protocols/' + protocol)
  if (stage.lightweight) read('protocols/' + stage.lightweight.protocol)
}

export const reviewProtocol = read('protocols/review')

// 分页和跨步只保留选择指引所需的字段，避免缓存整个工具响应或用户材料。
export function guidanceContext(step) {
  const { kind, stage, route, lightweight, preview, intent, queueId, reason } = step
  return { kind, taskId: step.taskId, stage, route, lightweight, preview, intent, queueId, reason, ...(step.constructionMode && { constructionMode: step.constructionMode }),
    depth: step.workflow?.depth ?? step.depth, mode: step.playbook?.mode ?? step.mode,
    single: Boolean(step.single), expressContext: Boolean(step.expressContext), occupied: Boolean(step.occupied),
    repairing: Boolean(step.repairing || step.revisionFeedback || step.codingFeedback || step.codingFailure || step.requirementsFeedback?.length || step.review?.findings?.length),
    recovery: Boolean(step.recovery || step.holds || step.codingFailure) }
}

// 模块名只取自插件本身。用户输入、项目文件和工具参数都不能指定读取路径。
export function selectGuidance(step) {
  const selected = new Map()
  function add(folder, ...names) {
    for (const name of names) {
      const key = folder + '/' + name
      selected.set(key, read(key))
    }
  }
  const operation = (...names) => add('operations', ...names)
  const protocol = (...names) => add('protocols', ...names)
  const agent = (...ids) => ids.forEach(id => addRole(selected, id, step.stage, step.depth ?? step.workflow?.depth ?? scopes[step.route]?.depth, step.team))
  const compose = () => { add('skills', 'composer'); agent('composer') }
  if (step.single && step.kind !== 'done') operation('single')
  if (!step.single && (step.queueId || step.kind === 'queue_next')) operation('queue')
  const questions = () => add('skills', 'question-rendering')
  if (['triage', 'proposal', 'routing', 'review', 'construction_mode', 'recompose', 'recovery', 'waiting', 'correct'].includes(step.kind)) questions()
  switch (step.kind) {
    case 'select_knowledge':
      for (const entry of step.team ?? []) {
        if (entry.role === 'shared' || step.inline?.includes(entry.role)) selected.set('team/' + entry.id, entry.text)
      }
      break
    case 'architecture': case 'architecture_report':
      operation('architecture')
      agent('architect')
      if (step.kind === 'architecture_report' && !step.occupied) compose()
      break
    case 'routing': case 'proposal': case 'start': operation(step.kind); break
    case 'triage':
      operation(step.preview ? 'triage' : 'active-triage')
      agent('product')
      if (step.preview && step.intent !== 'consultation') compose()
      break
    case 'recompose': operation('recompose'); compose(); break
    case 'recovery': operation('change'); compose(); break
    case 'review': protocol('approval'); break
    case 'waiting': if (step.reason === 'approval') protocol('approval'); break
    case 'run_stage': {
      const stage = definitions.find(s => s.id === step.stage)
      if (!stage) break
      if (stage.id === '1.2' || stage.id === '1.3' || (step.route === 'express' && stage.id === '2.5')) questions()
      selected.set('stages/' + stage.directory, engineeringGuidance(stage.manual))
      protocol('stage-execution', 'stage-completion', 'learnings')
      if (stage.id.startsWith('2.')) protocol('construction')
      if (['2.6', '2.7'].includes(stage.id)) protocol('loopback')
      if (step.repairing) protocol('review-repair')
      const modeChoice = step.route === 'feature' && !step.single && step.constructionMode
      if (stage.summaryConfirmation && scopes[step.route]?.summaryConfirmation && !skipDesignSummary(stage.id, modeChoice)) {
        questions()
        protocol('summary-confirmation')
      }
      const { lead, support, reviewer } = assignment(stage.id, step.route)
      const mode = step.mode ?? step.playbook?.mode ?? (step.lightweight ? 'inline' : stage.mode)
      if (mode !== 'inline' || support.length) protocol('collaboration')
      if (reviewer && (!step.lightweight || stage.id === '2.6' || step.playbook?.reviewer)) protocol('review')
      addRisks(selected, step.riskTopics)
      if (step.expressContext) operation('upgrade')
      if (step.lightweight) {
        protocol('light', stage.lightweight.protocol)
        if (stage.id === '2.5' && step.route === 'express') protocol('decisions')
      } else {
        protocol('submission', 'domain', ...(stage.protocols ?? []))
        if (stage.artifacts.some(a => a.name === 'traceability.json')) protocol('trace')
        if (stage.id < '2.6') protocol('inspect')
      }
      if (stage.lightweight) {
        if (step.route === 'bugfix') protocol('bugfix')
        if (step.route === 'refactor') protocol('refactor')
      }
      // 委派角色由各自的子代理接收。主对话只接收自己承担的视角。
      if (mode === 'inline') {
        agent(lead, ...support)
      } else {
        for (const entry of step.team ?? []) if (entry.role === 'shared') selected.set('team/' + entry.id, entry.text)
      }
      break
    }
  }
  if (['recovery', 'recompose'].includes(step.kind) || step.recovery || step.codingFailure) protocol('loopback')
  if (step.kind === 'correct' && step.repairing) protocol('review-repair')
  if (step.kind === 'correct' || step.recovery || step.holds || step.codingFailure || step.reason === 'refusal_limit') protocol('recovery')
  // 多角色共同执行时，先提供所有职责和团队指南，再提供内置方法。
  const order = key => key.startsWith('knowledge/') ? 2 : key.startsWith('team/') ? 1 : 0
  return new Map([...selected].sort(([a], [b]) => order(a) - order(b)))
}

// 只有压缩检查点之后仍可见的原生技能消息能证明模型持有相同正文。
export function missingGuidance(session, incoming, step) {
  if (step.kind === 'run_stage') {
    const stage = stageById.get(step.stage)
    step = { ...step, depth: step.depth ?? step.workflow?.depth ?? scopes[step.route]?.depth,
      mode: step.mode ?? step.playbook?.mode ?? (step.lightweight ? 'inline' : stage?.mode) }
  }
  const modules = new Map([['conductor', read('conductor')], ...selectGuidance(step)])
  return renderGuidance(session, incoming, step, modules)
}
