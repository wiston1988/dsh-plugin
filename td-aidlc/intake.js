import { assessmentTemplate, compose, loadPresets } from './composer.js'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite, directory } from './intent-store.js'
import { digest, WorkflowError } from './store.js'
import { routeChoices } from './workflow.js'
import { triageTemplate } from './triage.js'

// 启动入口只决定是否先分流和是否具有真人实施授权。模型根据实际差异选路线。
const direct = /^\/(feature|bugfix|express|refactor|aidlc)(?=$|[\s:：])(?:[\s:：]+)?([\s\S]*)$/iu
const proceed = /^(?:继续|好的?|可以|按计划执行|就按刚才说的做|开始(?:吧|实施|执行|研发)?|执行吧|按这个方案实施)[。！!]?$/u
const cancel = /^(?:取消(?:本次|这个|刚才的)?(?:需求|请求|任务)?|算了|(?:刚才那个需求|这个需求)?先?不做了|先不用做了)[。！!]?$/u
// “不要修改前端”限制局部范围。仅在动词没有局部宾语或明确指向整体时，认定全局只读。
const readOnly = /(?:不要|不用|先别|暂不|无需|禁止|不)(?:直接)?(?:动手|改代码|写代码|改|写|动|实现|开发|修复|实施|执行|启动|修改)(?:任何|(?:代码|文件|源码|项目)?(?=\s*(?:[，。！？!?、；;]|$)))|只读(?:分析|排查|查证|评估|查看|检查|[，。！!\s]|$)|只(?:做|需要)?(?:分析|讨论|解释|评审|看看|排查|查证|评估|给方案)/u
// 只解析显式协议和否定授权。所有未指定的消息留给对话模型结合上下文判断。
export function classifyMessage(text) {
  const match = direct.exec(text)
  let route = match?.[1].toLowerCase()
  let request = (match?.[2] ?? text).trim()
  if (!route && text.startsWith('/')) return { intent: 'command' }
  const named = route === 'aidlc' && /^--scope\s+(\S+)(?:\s+|$)/u.exec(request)
  if (route === 'aidlc' && request === '--scope') return { intent: 'description', route, request: '' }
  if (named) {
    request = request.slice(named[0].length).trim()
    if (routeChoices().some(item => item.route === named[1])) route = named[1]
  }
  const scope = named?.[1]
  if (route && !request) return { intent: 'description', route, scope, request }
  if (readOnly.test(request)) return { intent: 'consultation', request, readonly: true, route }
  return { intent: 'candidate', request, route, scope }
}

// 直接执行只认真人消息中完整、无歧义的指令。普通重评建议另行审批。
export function stageInstruction(request, command) {
  const text = request.trim().replace(/[。！!]$/u, '')
  const changes = { add: [], skip: [] }
  if (command && /^compose(?:\s+--(?:skip|add)\s+\d\.\d(?:,\d\.\d)*)+$/u.test(text)) {
    for (const [, key, ids] of text.matchAll(/--(skip|add)\s+([\d.,]+)/gu)) changes[key].push(...ids.split(','))
    return changes
  }
  const match = /^(?:请)?(跳过|删除|增加|加入|添加)(?:阶段)?\s*(\d\.\d(?:[、,，]\d\.\d)*)$/u.exec(text)
  if (!match) return
  changes[['跳过','删除'].includes(match[1]) ? 'skip' : 'add'] = match[2].split(/[、,，]/u)
  return changes
}

export function requestCalls(item) {
  const ref = { requestId: item.id }
  const closeCall = { action: 'intake', ...ref, resolution: 'close', reason: '' }
  if (item.intent === 'consultation') return { ...ref, intent: item.intent, closeCall }
  return {
    requestId: item.id, intent: item.intent, answers: item.answers, requestedScope: item.scope, ...(item.route && { requestedRoute: item.route }),
    proposeCall: { action: 'intake', ...ref, resolution: 'propose', assessment: assessmentTemplate(), route: '', title: '', triage: triageTemplate() },
    clarifyCall: { action: 'intake', ...ref, resolution: 'clarify', question: '' },
    composeCall: { action: 'intake', ...ref, resolution: 'compose', reason: '', queue: [] },
    closeCall,
  }
}

export function entryStep(item, current) {
  const requestId = item.id
  if (item.state === 'routing') {
    if (!current || current.id !== item.taskId || current.revision !== item.revision) throw new WorkflowError('原任务已变化，请重新确认新需求的归属。')
    return { kind: 'routing', requestId, request: item.text,
      current: { taskId: current.id, title: current.title, request: current.request, revision: current.revision },
      ...(item.compose && { command: 'compose' }),
      instruction: '用户要求重新编排或点名增删阶段用 reshape，change 填 replan。范围、行为、验收或依赖变化用 reshape，change 填 scope、narrow、expand、behavior、acceptance 或 dependency。对照当前目标判断 current（当前补充）、reshape（调整计划）、separate（独立工作）或 unsure（需选择）。问答用 consultation。不得直接推进或暂停原任务。',
      nextCall: { action: 'intake', resolution: 'relate', requestId, relation: '' } }
  }
  if (item.state === 'needs-info') return { kind: 'waiting', reason: item.text ? 'clarification' : 'description', requestId, question: item.question, notice: item.question }
  if (item.state === 'proposed') return { kind: 'proposal', requestId, ...structuredClone(item.proposal),
    nextCall: { action: 'start', requestId, proposalId: digest(JSON.stringify(item.proposal)) }, clarifyCall: requestCalls(item).clarifyCall }
}

// 原文仅在当前配置、工作区和主会话内保存。结束后保留有限编号用于识别重复消息，不归档普通聊天。
export function createIntake(ctx) {
  const cache = new WeakMap()
  const recent = new WeakMap()
  function data(session, workspace) {
    const cwd = workspace ?? ctx.workingDirectory.get?.(session)
    const saved = cache.get(session)
    if (saved && (!cwd || saved.cwd === cwd)) return saved
    let key
    try {
      key = cwd && realpathSync(cwd)
    } catch (error) {
      ctx.logger.warn('定位分流工作区失败，本轮仅在内存中分流\n%s', error.stack ?? String(error))
    }
    if (saved && saved.key === key) return saved
    const record = { cwd, key, past: [], deferred: [] }
    if (key) {
      try {
        const folder = directory(ctx.profileContext.dir, 'td-aidlc')
        record.path = join(folder, 'request-' + digest(JSON.stringify([key, String(session.id)])) + '.json')
        const stat = lstatSync(record.path, { throwIfNoEntry: false })
        if (stat) {
          if (!stat.isFile()) throw new WorkflowError('请求记录不是普通文件。')
          const value = JSON.parse(readFileSync(record.path, 'utf8'))
          const valid = item => item && typeof item.id === 'string' && typeof item.text === 'string' && Array.isArray(item.answers)
            && ['development', 'consultation', 'candidate'].includes(item.intent)
            && ['received', 'routing', 'needs-info', 'previewed', 'proposed'].includes(item.state)
            && (item.state !== 'proposed' || item.proposal)
          if (!Array.isArray(value.past) || !value.past.every(item => typeof item?.id === 'string')
            || !Array.isArray(value.deferred) || !value.deferred.every(valid) || (value.open && !valid(value.open))
            || value.feedback && (!Array.isArray(value.feedback) || !value.feedback.every(note => typeof note?.taskId === 'string'))) {
            throw new WorkflowError('请求记录格式异常。')
          }
          Object.assign(record, { past: value.past, deferred: value.deferred, open: value.open, feedback: Array.isArray(value.feedback) ? value.feedback : [] })
        }
      } catch (error) {
        ctx.logger.warn('恢复分流请求失败，改用本轮原文和启动确认\n%s', error.stack ?? String(error))
      }
    }
    if (saved && !saved.key && saved.open) {
      record.open = saved.open
      save(record)
    }
    cache.set(session, record)
    return record
  }
  function save(record) {
    if (!record.path) return
    try {
      directory(ctx.profileContext.dir, 'td-aidlc', true)
      const { open, past, deferred, feedback } = record
      // 未判断用途的自然语言仅驻留本轮内存，避免把普通问候写入请求文件。
      const transient = open?.state === 'received' && !open.explicit && !open.answers.length && !open.checked
      atomicWrite(record.path, JSON.stringify({ open: transient ? undefined : open, past, deferred, feedback }))
    } catch (error) {
      ctx.logger.warn('分流请求暂存失败，本轮保留内存记录\n%s', error.stack ?? String(error))
    }
  }
  function retire(record, state) {
    if (!record.open) return
    const { id, messageId } = record.open
    record.past = [...record.past.slice(-31), { id, messageId, state }]
    delete record.open
  }
  function replace(session, item, state = 'superseded') {
    const record = data(session)
    retire(record, state)
    record.open = item
    save(record)
    return item
  }
  function fresh(text, messageId, intent, route) {
    return { id: randomUUID(), text, messageId, intent, route, answers: [], state: 'received' }
  }
  function accept(session, messageId, text, task) {
    const record = data(session)
    record.seen = true
    const prior = record.open
    if (prior?.messageId === messageId || record.past.some(item => item.messageId === messageId)
      || record.deferred.some(item => item.messageId === messageId) || task?.startMessageId === messageId) return { pending: prior }
    const { request, intent, route, readonly, scope } = classifyMessage(text)
    recent.delete(session)
    if (cancel.test(text) && prior) {
      replace(session, undefined, 'cancelled')
      return {}
    }
    if (intent === 'command' || readonly && !route && !task) {
      if (readonly) recent.set(session, { messageId, text, key: record.key, readonly: true })
      if (prior) replace(session, undefined)
      return {}
    }
    const supplement = /^(?:补充|还有|另外还要|再加|同时需要|范围是|就按此前)/u.test(text)
    if (prior && !route && (prior.state === 'needs-info' || supplement && prior.state !== 'routing')
      && !readonly && !/^(?:另一个|换个需求|新需求|改为做)/u.test(text)) {
      const answer = { question: prior.question ?? '补充原需求', answer: text, messageId }
      const item = fresh(prior.text ? prior.text + '\n补充：' + text : text, messageId, prior.intent, prior.route)
      item.answers = [...prior.answers, answer]
      item.rootId = prior.rootId ?? prior.id
      item.explicit = prior.explicit
      item.unverified = prior.unverified
      item.scope = prior.scope
      if (task) Object.assign(item, { state: 'routing', taskId: task.id, revision: task.revision })
      return { pending: replace(session, item, 'answered') }
    }
    if (task && !prior && proceed.test(text)) return {}
    if (prior && proceed.test(text)) {
      if (prior.state === 'proposed' || prior.state === 'routing') return { pending: prior }
      Object.assign(prior, { checked: false, state: 'received' })
      save(record)
      return { pending: prior }
    }
    const item = fresh(request, messageId, intent === 'description' ? 'candidate' : intent, route === 'aidlc' ? undefined : route)
    item.explicit = Boolean(route)
    item.compose = route === 'aidlc' && /^compose(?:\s|$)/u.test(request)
    item.scope = scope
    if (!request) Object.assign(item, { state: 'needs-info', question: '请描述要开发的功能或待修复的现象。' })
    else if (task && !readonly) Object.assign(item, { state: 'routing', taskId: task.id, revision: task.revision })
    return { pending: replace(session, item) }
  }
  // 首调钩子缺失时只采信本对话最新真人消息，降级获取的文本始终需要确认。
  function fromHistory(session, record) {
    const nodes = session.surface?.nodes
    if (!nodes || typeof session.eventAt !== 'function') return
    for (const seq of Array.from(nodes).reverse()) {
      const event = session.eventAt(seq)
      if (event?.type !== 'user/message' || event.data?.source?.kind !== 'user') continue
      const message = event.data
      const messageId = String(message.id)
      if (record.past.some(item => item.messageId === messageId)) return
      const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
      if (!text || text.startsWith('/') && !direct.test(text)) return
      const { request, readonly, route, scope } = classifyMessage(text)
      if (request) return { text: request, messageId, readonly, route, scope, key: record.key }
      return
    }
  }
  function fallback(session, supplied) {
    const record = data(session)
    let last = recent.get(session)
    if (!record.open && !last && !record.seen) {
      try {
        last = fromHistory(session, record)
      } catch (error) {
        ctx.logger.warn('读取最近真人消息失败，请按分流指令补入原文\n%s', error.stack ?? String(error))
      }
    }
    if (!record.open && last && !last.taskId && last.key === record.key) {
      recent.delete(session)
      return replace(session, { ...fresh(last.text, last.messageId, last.readonly ? 'consultation' : 'candidate',
        last.route === 'aidlc' ? undefined : last.route), scope: last.scope, explicit: !!last.route, unverified: true })
    }
    if (!record.open && supplied) return replace(session, fresh(supplied, null, readOnly.test(supplied) ? 'consultation' : 'candidate'))
    return record.open
  }
  function routeUnrecognized(session, current, supplied) {
    const last = recent.get(session)
    if (!last || last.taskId !== current.id || last.text !== supplied || last.key !== data(session).key) return
    recent.delete(session)
    return replace(session, { ...fresh(last.text, last.messageId, 'candidate'),
      state: 'routing', taskId: current.id, revision: current.revision })
  }
  function recover(session, tasks) {
    const record = data(session)
    const pending = record.open
    if (record.feedback?.length) {
      const valid = record.feedback.filter(note => tasks.some(task => task.id === note.taskId && task.revision === note.revision))
      if (valid.length !== record.feedback.length) {
        record.feedback = valid
        save(record)
      }
    }
    if (!pending) return
    if (tasks.some(task => task.requestId === pending.id)) return replace(session, undefined, 'started')
    if (pending.state !== 'routing') return
    const active = tasks.find(task => task.status === 'active' && task.owner === String(session.id))
    if (!active) {
      pending.state = 'received'
      pending.intent = 'candidate'
    } else if (pending.taskId !== active.id || pending.revision !== active.revision) {
      Object.assign(pending, { id: randomUUID(), taskId: active.id, revision: active.revision })
    } else return
    save(record)
  }
  function defer(session) {
    const record = data(session)
    record.deferred.push({ ...record.open, state: 'received', checked: false, intent: 'candidate' })
    delete record.open
    save(record)
  }
  function take(session, id) {
    const record = data(session)
    const index = record.deferred.findIndex(item => item.id === id)
    if (record.open || index < 0) throw new WorkflowError('独立请求已过期或存在待处理的请求。')
    record.open = record.deferred.splice(index, 1)[0]
    save(record)
    return record.open
  }
  return { accept, fallback, defer, take, data, recover, routeUnrecognized, get: session => data(session).open,
    save: session => save(data(session)), finish: (session, state) => replace(session, undefined, state) }
}

export function assertCurrent(book, session, item) {
  if (!item || book.get(session) !== item) throw new WorkflowError('分流请求已过期，请重新调用 next。')
}

export async function resolveIntake({ workspace, book, args, current, exec, ask, required, validateQueue, validateTriage }) {
  const session = exec.agent.session
  const item = book.get(session)
  if (!item || item.id !== args.requestId) throw new WorkflowError('分流请求已过期，请重新调用 next。')
  const { resolution, relation } = args
  if (item.intent === 'consultation' && resolution !== 'close') throw new WorkflowError('用户仅要求只读查证，不能启动或推进任务。')
  if (item.state === 'routing' && resolution !== 'close') {
    entryStep(item, current)
    if (resolution !== 'relate' || !['current', 'reshape', 'separate', 'unsure', 'consultation'].includes(relation)) {
      throw new WorkflowError('请先确认这条消息与当前任务的归属。')
    }
    let choice = item.compose ? 'reshape' : relation
    if (!item.compose && (relation === 'separate' || relation === 'unsure' || item.explicit && relation !== 'consultation')) {
      const answer = await ask(exec, '这条请求如何处理？', [
        ['继续当前任务', '作为当前任务的补充，沿用原审批。'], ['调整计划', '保留原任务，核对是否需要修订或回退。'],
        ['独立任务', '暂存新请求，当前任务完成或暂停后再独立分流。'],
      ], '当前任务：' + current.title + '\n新请求：' + item.text)
      assertCurrent(book, session, item)
      choice = { '继续当前任务': 'current', '调整计划': 'reshape', '独立任务': 'separate' }[answer.choice]
      if (!choice) return { kind: 'waiting', reason: 'relation', notice: '尚未决定新请求归属，保留原任务。' }
    }
    if (choice === 'separate') {
      book.defer(session)
      return { kind: 'deferred', requestId: item.id, notice: '已保存独立请求，当前工作未改变。完成或暂停后调用 next 取回。' }
    }
    if (choice === 'current' || choice === 'reshape') {
      const record = book.data(session)
      record.feedback = [...(record.feedback ?? []), { taskId: current.id, revision: current.revision,
        relation: choice, request: item.text, requestId: item.id }]
    }
    book.finish(session, choice)
    if (choice === 'consultation') return { kind: 'answered', notice: '直接回答，不推进任务。' }
    return { kind: 'related', relation: choice, request: item.text, ...(item.compose && { command: 'compose' }), nextCall: { action: 'next' },
      notice: choice === 'reshape' ? '按当前阶段核对需求和计划，按需使用 rewind 或 amend_plan，不能沿用已失效的授权。' : '按当前任务处理补充信息。' }
  }
  if (resolution === 'close') {
    const notice = required(args.reason, '停止分流的原因', 1600)
    book.finish(session, 'closed')
    return { kind: 'answered', notice }
  }
  if (item.state === 'needs-info') return entryStep(item, current)
  if (!['previewed', 'proposed'].includes(item.state)) throw new WorkflowError('请先按 triageCall 读取完整请求。')
  if (resolution === 'clarify') {
    const question = required(args.question, '分流问题', 1000)
    delete item.proposal
    Object.assign(item, { state: 'needs-info', question })
  } else if (resolution === 'compose') {
    const reason = required(args.reason, '组合方案理由', 1600)
    validateQueue(args.queue, item.scope ?? item.route)
    if (item.route && args.queue[0].route !== item.route) throw new WorkflowError('组合方案首项须保留指定路线。')
    item.proposal = { reason, queue: structuredClone(args.queue), routes: routeChoices() }
    item.state = 'proposed'
  } else if (resolution === 'propose') {
    const triage = validateTriage(args.triage)
    if (triage.state === 'needs-info') {
      Object.assign(item, { state: 'needs-info', question: triage.question })
      delete item.proposal
    } else if (triage.state !== 'ready-for-agent') {
      book.finish(session, triage.state)
      return { kind: 'parked', reason: triage.state, notice: triage.summary }
    } else {
      const profile = routeChoices().find(option => option.route === args.route)
      if (!profile || item.route && item.route !== args.route) throw new WorkflowError('没有匹配路线，请使用 clarifyCall 补问或 composeCall 组合独立目标。')
      if ((args.route === 'bugfix') !== (triage.category === 'bug')) {
        throw new WorkflowError('缺陷类别与路线不一致，请核对预期行为和现有证据，必要时使用 clarifyCall。')
      }
      const title = required(args.title, '任务标题', 100)
      if ((args.route === 'refactor') !== (triage.category === 'refactor')) throw new WorkflowError('纯重构使用 refactor，行为变化请先澄清。')
      const plan = compose(args.route, args.assessment, { workspace, presets: loadPresets(workspace), named: item.scope ?? item.route })
      item.proposal = { route: args.route, title, triage, profile, assessment: args.assessment, plan }
      item.state = 'proposed'
    }
  } else throw new WorkflowError('请选择指令提供的分流动作。')
  book.save(session)
  return entryStep(item, current)
}
