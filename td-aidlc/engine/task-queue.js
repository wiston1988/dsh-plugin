import { randomUUID } from 'node:crypto'
import { compose, planText } from './composer.js'
import { WorkflowError } from './store.js'
import { routes, routeLabels } from './workflow.js'

export function newTask({ title, request, route, plan, id = randomUUID() }, owner) {
  const date = new Date().toISOString().slice(2, 10).replaceAll('-', '')
  const words = title.normalize('NFC').match(/[\p{L}\p{N}]+/gu)?.join('-') ?? route
  const label = Array.from(words).slice(0, 32).join('').replace(/-$/, '')
  return { id, title, request, route, plan, index: 0, revision: 0, intentDirectory: date + '-' + label,
    ...(plan.assessment.excludedPaths?.length && { excludedPaths: plan.assessment.excludedPaths }),
    owner, status: 'active', artifacts: {}, history: [] }
}

// 只允许引用排在前面的任务，确认卡的顺序就是合法的执行顺序。
export function prepareQueue(input, required, current, presets = [], named, workspace) {
  if (!Array.isArray(input) || input.length < 2) throw new WorkflowError('队列至少需要两项可分别交付的任务。')
  const seen = new Set()
  return input.map((row, i) => {
    const title = required(row?.title, '任务标题', 100)
    const request = required(row.request, '子任务范围')
    if (/[\r\n]/u.test(title) || seen.has(title)) throw new WorkflowError('请为每项任务填写不同的单行标题。')
    seen.add(title)
    const { route, dependsOn } = row
    if (!Object.hasOwn(routes, route) || typeof route !== 'string') throw new WorkflowError('请为每项任务指定有效路线。')
    if (!i && current && route !== current.route) throw new WorkflowError('首项须保留用户指定的路线，存在冲突请先澄清。')
    if (!Array.isArray(dependsOn) || dependsOn.some(n => !Number.isSafeInteger(n) || n < 1 || n > i)
      || new Set(dependsOn).size !== dependsOn.length) throw new WorkflowError('前置任务须为不重复的前序编号，从 1 开始，无依赖填空数组。')
    return { id: !i && current ? current.id : randomUUID(), title, request, route, plan: compose(route, row.assessment, { workspace, presets, named: !i ? named : undefined }), dependsOn: [...dependsOn] }
  })
}

export function queueDetail(plan) {
  return plan.map(({ title, route, request, dependsOn, plan }, i) =>
    (i + 1) + '. ' + title + '（' + routeLabels[route] + '，前置任务 ' + (dependsOn.join('、') || '无') + '）\n    '
    + planText(plan) + '\n    ' + request.replace(/\n/g, '\n    ')).join('\n\n')
}

// 清单随首项一次落盘。任务自身的状态是唯一进度依据，不另存容易失步的游标。
export function queueView(state, id) {
  const root = state.tasks[id]
  if (!root?.queuePlan) throw new WorkflowError('缺少队列首项记录，请恢复完整的任务目录。')
  const items = root.queuePlan.map(({ id: taskId, title, route, dependsOn }, i) => {
    const task = state.tasks[taskId]
    const waiting = dependsOn.some(n => state.tasks[root.queuePlan[n - 1].id]?.status !== 'completed')
    const status = task?.blockedReason ? 'blocked' : task?.status ?? (waiting ? 'waiting' : 'ready')
    return { number: i + 1, taskId, title, route: task?.route ?? route, dependsOn, status,
      ...(task?.blockedReason && { reason: task.blockedReason }) }
  })
  const active = items.find(item => item.status === 'active')
  const paused = items.find(item => item.status === 'paused')
  const ready = items.find(item => item.status === 'ready')
  const status = active ? 'active' : paused ? 'paused' : ready ? 'ready'
    : items.every(item => item.status === 'completed') ? 'completed' : 'blocked'
  const resume = paused ?? ready ?? items.find(item => item.status === 'blocked')
  return { id, status, items, ...(!active && resume && { resumeCall: { action: 'resume', taskId: resume.taskId } }) }
}

export function startNext(state, queueId, session, store, event) {
  const queue = queueView(state, queueId)
  if (queue.status !== 'ready') return
  const next = queue.items.find(item => item.status === 'ready')
  const created = newTask(state.tasks[queueId].queuePlan[next.number - 1], session)
  created.queueId = queueId
  event(created, '启动任务', session, { source: '已确认的任务队列', queueId, number: next.number })
  store.commit(state, created)
  state.tasks[created.id] = created
  return created
}
