import { readFileSync } from 'node:fs'
import { digest } from './store.js'
import { assignment, definitions, depths, personas, scopes, stageById } from './catalog.js'

const modules = new Map()
function read(name) {
  if (!/^[a-z-]+(?:\/[a-z-]+){0,2}$/.test(name)) throw new Error('指引名称无效 ' + name)
  if (!modules.has(name)) {
    const body = readFileSync(new URL('../methodology/' + name + '.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
    if (!body) throw new Error('指引为空 ' + name)
    modules.set(name, body)
  }
  return modules.get(name)
}
const extraTopics = {
  composer: ['risk', 'composition'], product: ['elicitation'], architect: ['boundary', 'dependency'],
  developer: ['scan'],
}

function addRole(modules, id, stage, depth, team) {
  const role = personas.get(id)
  if (!role) throw new Error('没有找到角色指引 ' + id)
  modules.set('agents/' + role.name, role.body)
  for (const entry of team ?? []) {
    if (entry.role === 'shared' || entry.role === id) modules.set('team/' + entry.id, entry.text)
  }
  const levels = stageById.get(stage)?.knowledge[id]
  const topics = levels ? depths.slice(0, depths.indexOf(depth ?? 'standard') + 1).flatMap(d => levels[d]) : extraTopics[id] ?? []
  for (const topic of topics) {
    const key = 'knowledge/' + id + '/' + topic
    modules.set(key, read(key))
  }
}

export function roleBrief(id, stage, depth, team) {
  const modules = new Map()
  addRole(modules, id, stage, depth, team)
  return [...modules.values()].join('\n\n')
}
for (const id of Object.keys(extraTopics)) roleBrief(id)
for (const stage of definitions) {
  for (const id of Object.keys(stage.knowledge)) roleBrief(id, stage.id, 'comprehensive')
  for (const protocol of stage.protocols ?? []) read('protocols/' + protocol)
  if (stage.lightweight) read('protocols/' + stage.lightweight.protocol)
}

// 分页和跨步只保留选择指引所需的字段，避免缓存整个工具响应或用户材料。
export function guidanceContext(step) {
  const { kind, stage, route, lightweight, preview, intent, queueId, reason } = step
  return { kind, stage, route, lightweight, preview, intent, queueId, reason,
    depth: step.workflow?.depth ?? step.depth, mode: step.playbook?.mode ?? step.mode,
    single: Boolean(step.single), expressContext: Boolean(step.expressContext), occupied: Boolean(step.occupied),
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
  const compose = () => { protocol('assessment', 'compose'); agent('composer') }
  if (step.single && step.kind !== 'done') operation('single')
  if (!step.single && (step.queueId || step.kind === 'queue_next')) operation('queue')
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
      if ((step.mode ?? step.playbook?.mode ?? (step.lightweight ? 'inline' : stage.mode)) === 'inline') {
        const { lead, support } = assignment(stage.id, step.route)
        agent(lead, ...support)
      } else {
        for (const entry of step.team ?? []) if (entry.role === 'shared') selected.set('team/' + entry.id, entry.text)
      }
      break
    }
  }
  if (step.kind === 'correct' || step.recovery || step.holds || step.codingFailure || step.reason === 'refusal_limit') protocol('recovery')
  // 多角色共同执行时，先提供所有职责和团队指南，再提供内置方法。
  const order = key => key.startsWith('knowledge/') ? 2 : key.startsWith('team/') ? 1 : 0
  return new Map([...selected].sort(([a], [b]) => order(a) - order(b)))
}

// 只有压缩检查点之后仍可见的原生技能消息能证明模型持有相同正文。
export function missingGuidance(session, incoming, step) {
  const modules = new Map([['conductor', read('conductor')], ...selectGuidance(step)])
  let checkpoint = -1
  const visible = new Map()
  function observe(message, seq) {
    if (message.source?.kind === 'compact-checkpoint') checkpoint = Math.max(checkpoint, seq)
    if (message.source?.kind !== 'skill-invocation' || message.source.name !== 'td-aidlc') return
    for (const line of message.content?.[0]?.text?.split('\n') ?? []) {
      if (line.startsWith('<!-- td-guide ')) visible.set(line, Math.max(seq, visible.get(line) ?? -1))
    }
  }
  for (const seq of session.surface?.nodes ?? []) {
    const event = session.eventAt(seq)
    if (event?.type === 'user/message') observe(event.data, seq)
  }
  incoming.forEach(message => observe(message, Number.MAX_SAFE_INTEGER))
  const parts = []
  for (const [key, body] of modules) {
    const marker = '<!-- td-guide ' + key + ' ' + digest(body) + ' -->'
    if ((visible.get(marker) ?? -1) <= checkpoint) parts.push(marker + '\n' + body)
  }
  return parts.join('\n\n')
}
