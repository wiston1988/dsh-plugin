import { digest } from './store.js'

// 只存最近清单与最多二十次披露的计数，不保存用户正文、产物或历史消息。
const latest = new WeakMap()
const history = new WeakMap()
export function disclosureStatus(session) {
  let lastModelUsage = null
  for (const seq of [...(session.surface?.nodes ?? [])].reverse()) {
    const event = session.eventAt(seq)
    if (event?.type === 'assistant/message' && event.data.usage) {
      lastModelUsage = event.data.usage
      break
    }
  }
  return structuredClone({ kind: 'disclosure', lastSelection: latest.get(session) ?? null, recent: history.get(session) ?? [], lastModelUsage,
    notice: '统计当前主会话最近一次指引选择。字符数只计模块正文。用量来自最近一条提供用量的可见模型消息，不能归因到单个模块。' })
}

export function renderGuidance(session, incoming, step, modules) {
  const visible = new Map()
  let current, compacted = false
  function observe(message) {
    if (message.source?.kind === 'compact-checkpoint') {
      visible.clear()
      current = undefined
      compacted = true
      return
    }
    if (message.source?.kind !== 'skill-invocation' || message.source.name !== 'td-aidlc') return
    for (const line of message.content?.[0]?.text?.split('\n') ?? []) {
      if (line.startsWith('<!-- td-guide ')) visible.set(line.split(' ')[2], line)
      if (line.startsWith('<!-- td-active ')) current = line
    }
  }
  for (const seq of session.surface?.nodes ?? []) {
    const event = session.eventAt(seq)
    if (event?.type === 'user/message') observe(event.data)
  }
  incoming.forEach(observe)
  const parts = []
  const roster = []
  let characters = 0, sentCharacters = 0
  for (const [key, body] of modules) {
    const marker = '<!-- td-guide ' + key + ' ' + digest(body) + ' -->'
    const size = [...body].length
    characters += size
    roster.push(marker)
    if (visible.get(key) !== marker) {
      parts.push(marker + '\n' + body)
      sentCharacters += size
    }
  }
  const { kind, taskId, stage, route, depth, mode } = step
  const scope = { kind, taskId, stage, route, depth, mode }
  for (const key of Object.keys(scope)) if (scope[key] === undefined) delete scope[key]
  const active = '<!-- td-active ' + digest(JSON.stringify([scope, roster])) + ' -->'
  const names = [...modules.keys()]
  const restoring = compacted && !current
  latest.set(session, { ...scope, modules: names, count: names.length, characters, sentCharacters,
    sent: parts.length, reused: names.length - parts.length, restored: restoring ? parts.length : 0 })
  if (current !== active || parts.length) {
    const { count, sent, reused, restored } = latest.get(session)
    const recent = history.get(session) ?? []
    recent.push({ ...scope, count, sent, reused, restored, characters, sentCharacters })
    history.set(session, recent.slice(-20))
    const heading = [taskId, stage, kind, route, depth, mode].filter(Boolean).join(' · ')
    parts.unshift([active, '当前有效指引（' + heading + '）', names.join('、'),
      '旧阶段和清单外的执行指令失效。主技能的权限约束始终有效。沿用仍有效的业务决定、审批、产物和证据。以当前宿主回执为准。',
      restoring && (kind?.startsWith('architecture') ? '压缩后保持只读体检范围，不能切换到实施。'
        : '压缩后先重新 next，核对已批准产物、阶段记忆、审计时间线、任务状态及执行摘要。冲突或缺失时先查证，不重放已提交操作。')
    ].filter(Boolean).join('\n'))
  }
  return parts.join('\n\n')
}
