import { readFileSync, readdirSync } from 'node:fs'
import { digest } from './store.js'
import { definitions, scopes } from './catalog.js'

const modules = new Map()
function read(name) {
  if (!/^[a-z]+\/[a-z-]+$/.test(name)) throw new Error('指引名称无效 ' + name)
  if (!modules.has(name)) {
    const body = readFileSync(new URL('../methodology/' + name + '.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
    if (!body) throw new Error('指引为空 ' + name)
    modules.set(name, body)
  }
  return modules.get(name)
}
const roles = new Map()
for (const file of readdirSync(new URL('../methodology/agents/', import.meta.url))) {
  if (!file.endsWith('.md')) continue
  const key = file.slice(0, -3)
  const persona = read('agents/' + key)
  const name = persona.split('\n')[0].slice(2)
  if (!name || roles.has(name)) throw new Error('角色名为空或重复 ' + file)
  roles.set(name, persona + '\n' + read('knowledge/' + key))
}

export function roleBrief(name) {
  if (!roles.has(name)) throw new Error('没有找到角色指引 ' + name)
  return roles.get(name)
}
for (const stage of definitions) {
  stage.roles.forEach(roleBrief)
  for (const protocol of stage.protocols ?? []) read('protocols/' + protocol)
  if (stage.lightweight) read('protocols/' + stage.lightweight.protocol)
}

// 分页和跨步只保留选择指引所需的字段，避免缓存整个工具响应或用户材料。
export function guidanceContext(step) {
  const { kind, stage, route, lightweight, preview, intent, queueId, reason } = step
  return { kind, stage, route, lightweight, preview, intent, queueId, reason,
    single: Boolean(step.single), expressContext: Boolean(step.expressContext), occupied: Boolean(step.occupied),
    recovery: Boolean(step.recovery || step.holds || step.codingFailure) }
}

// 模块名只取自插件本身。用户输入、项目文件和工具参数都不能指定读取路径。
export function selectGuidance(step) {
  const selected = new Map()
  function add(folder, ...names) {
    for (const name of names) {
      const key = folder + '/' + name
      selected.set(key, folder === 'agents' ? roleBrief(name) : read(key))
    }
  }
  const operation = (...names) => add('operations', ...names)
  const protocol = (...names) => add('protocols', ...names)
  const agent = (...names) => add('agents', ...names)
  const compose = () => { protocol('assessment', 'compose'); agent('编排') }
  if (step.single && step.kind !== 'done') operation('single')
  if (!step.single && (step.queueId || step.kind === 'queue_next')) operation('queue')
  switch (step.kind) {
    case 'architecture': case 'architecture_report':
      operation('architecture')
      agent('架构')
      if (step.kind === 'architecture_report' && !step.occupied) compose()
      break
    case 'routing': case 'proposal': case 'start': operation(step.kind); break
    case 'triage':
      operation(step.preview ? 'triage' : 'active-triage')
      agent('需求')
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
      if (step.lightweight || stage.mode === 'inline') {
        agent(stage.roles[0])
        if (!step.lightweight && scopes[step.route]?.collaborators) {
          agent(...stage.roles.slice(1).filter(name => !name.endsWith('评审')))
        }
      }
      break
    }
  }
  if (step.kind === 'correct' || step.recovery || step.holds || step.codingFailure || step.reason === 'refusal_limit') protocol('recovery')
  return selected
}

// 只有压缩检查点之后仍可见的原生技能消息能证明模型持有相同正文。
export function missingGuidance(session, incoming, step) {
  const modules = selectGuidance(step)
  if (!modules.size) return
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
