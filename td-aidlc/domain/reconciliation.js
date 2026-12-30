import { digest, WorkflowError } from '../store.js'
import { domainId, glossaryPath, mapPath, adrDirectory, documentType } from './map.js'
import { currentAdr } from './adr.js'

const split = value => value ? value.split(/[、，,]/u).map(s => s.trim()) : []
const adrNumber = /^ADR-(?:\d{4}|[1-9]\d{4,})$/

export function validKey(key, adr) {
  if (typeof key !== 'string') return false
  const [domain, name, ...extra] = key.split('::')
  if (extra.length || !name || name.trim() !== name || /[\n\r、，,]/u.test(name)) return false
  if (adr) return (domainId(domain) || domain === 'global') && adrNumber.test(name) && name !== 'ADR-0000'
  return domainId(domain) && !/^ADR-\d+$/.test(name)
}

export function parseLinks(item) {
  const refs = new Map()
  for (const field of ['关联词表', '修订词表', '撤回词表', '关联决策']) {
    const adr = field === '关联决策'
    for (const key of split(item.links[field])) {
      if (!validKey(key, adr) || refs.has(key)) {
        item.errors.push(item.id + ' 请使用不重复的限定标识，如 ' + (adr ? 'ordering::ADR-0001' : 'ordering::状态') + '，请核对 ' + key)
      } else refs.set(key, field)
    }
  }
  item.refs = refs
  item.requirements = split(item.links.关联需求)
  if (item.requirements.some(id => !/^N?FR\d+(?:\.\d+)?$/.test(id))) item.errors.push(item.id + ' 关联需求须使用 FR 或 NFR 编号。')
}

export function bindingStamp(item, key) {
  return digest(JSON.stringify([item.stamp, item.refs.get(key), item.requirements]))
}

const pair = (id, key) => JSON.stringify([id, key])
function latestBindings(history) {
  const latest = new Map()
  for (const entry of history) {
    if (entry.stage === '1.3' && entry.decisionId && entry.key && entry.bindingStamp) latest.set(pair(entry.decisionId, entry.key), entry)
  }
  return latest
}

export function recordFor(snapshot, key) {
  return snapshot.terms.get(key) ?? snapshot.documents.get(snapshot.index.adrPaths[key])
}

// 关联声明、当前磁盘和已核实的事件三方对账。关联同一文件的不同词条互不清除待办。
export function resolveKnowledgeActions(graph, history, snapshot) {
  const latest = latestBindings(history)
  const actions = []
  const references = []
  const { index } = snapshot
  const seen = new Set()
  function check(item, key, entry) {
    const [domain] = key.split('::')
    const adr = validKey(key, true)
    const current = recordFor(snapshot, key)
    const field = item?.refs.get(key)
    const decisionId = item?.id ?? entry.decisionId
    const path = current?.path ?? entry?.path ?? (adr ? adrDirectory(domain) : glossaryPath(domain))
    const add = (action, reason) => actions.push({ decisionId, domain, key, path, action, reason })
    if (entry?.operation === 'decline' && (!field || entry.bindingStamp === bindingStamp(item, key))) return
    if (entry?.operation === 'remove' && !current && (!field || item.obsolete || field === '撤回词表')) return
    if (adr && index.supersededBy[path] && entry && !field) return
    if (!item || !item.stamp) {
      if (entry && entry.operation !== 'remove') add('review', item ? '决定或其前置尚未核对' : '原题已删除，请恢复并注明状态')
      return
    }
    const unchanged = entry?.bindingStamp === bindingStamp(item, key) && entry.hash === (current?.hash ?? null)
    if (!field || item.obsolete || field === '撤回词表') {
      if (unchanged && entry.operation === 'retain') return
      if (adr && index.supersededBy[path]) return
      if (current && (entry || field === '撤回词表')) add(adr ? 'review_adr' : 'withdraw_term', item.obsolete ? '原决定已失效' : '关联已移除或要求撤回')
      else if (field === '撤回词表' && !entry) add('review', '没有对应词条或原写入，请核对撤回依据')
      return
    }
    if (domain !== 'global' && !index.domains.some(row => row.id === domain)) {
      actions.push({ decisionId, domain, key, path: mapPath, action: 'register_domain', reason: '先确认业务边界并登记领域' })
    } else if (!current) add(adr ? 'create_adr' : 'create_term', '已声明但尚未写入')
    else if (adr && index.supersededBy[path]) {
      const replacement = documentType(currentAdr(index, path)).key
      if (!item.refs.has(replacement)) add('review_adr', '请关联当前有效决定 ' + replacement)
    } else {
      references.push({ decisionId, key, path, requirements: item.requirements, hash: current.hash,
        decisionStamp: item.stamp, bindingStamp: bindingStamp(item, key) })
      if (entry && !unchanged) add(adr ? 'review_adr' : 'review_term', '决定、关联或资料内容已变化')
      else if (!entry && field === '修订词表') add('update_term', '待修订已有词条')
    }
  }
  for (const item of graph.sources.values()) {
    for (const key of item.refs.keys()) {
      const id = pair(item.id, key)
      seen.add(id)
      check(item, key, latest.get(id))
    }
  }
  for (const [id, entry] of latest) if (!seen.has(id)) check(graph.sources.get(entry.decisionId), entry.key, entry)
  return { knowledgeActions: actions, references }
}

export function changeSources(graph, history, changes) {
  if (graph.result.issues.length) throw new WorkflowError(graph.result.issues.join('。'))
  const latest = latestBindings(history)
  return changes.map(change => {
    const { key, operation } = change
    const items = [...graph.sources.values()].filter(item => item.refs.has(key))
    const prior = [...latest.values()].filter(row => row.key === key && !['remove', 'decline'].includes(row.operation))
    const active = items.filter(item => item.stamp && !item.obsolete && item.refs.get(key) !== '撤回词表')
    if (operation !== 'remove') {
      if (items.some(item => !item.stamp)) throw new WorkflowError('请先核对该资料所有未决来源：' + key)
      if (validKey(key, true) && active.length && active.every(item => {
        const row = latest.get(pair(item.id, key))
        return row?.operation === 'decline' && row.bindingStamp === bindingStamp(item, key)
      })) throw new WorkflowError('用户已拒绝本次 ADR 提议，决定未变化时请勿重复申请。')
      if (!active.length) throw new WorkflowError('请先在已回答且有效的题下关联 ' + key + '，并核对前置决定。')
      return { ...change, sources: active }
    }
    if (active.length || items.some(item => !item.stamp)) throw new WorkflowError(key + ' 仍有有效或未决关联，请先核对其他来源。')
    const sources = new Set(items.filter(item => !item.obsolete && item.refs.get(key) === '撤回词表'))
    for (const row of prior) {
      const item = graph.sources.get(row.decisionId)
      if (!item?.stamp || row.hash !== change.previous) throw new WorkflowError(key + ' 原依据或词条已变化，请先复核。')
      sources.add(item)
    }
    if (!sources.size) throw new WorkflowError('撤回须有原写入记录或已确认的撤回依据：' + key)
    return { ...change, sources: [...sources] }
  })
}

function list(row, field) {
  const values = Object.hasOwn(row, field) ? row[field] : []
  if (!Array.isArray(values) || new Set(values).size !== values.length || values.some(value => typeof value !== 'string')) {
    throw new WorkflowError(row.id + ' 的 ' + field + ' 必须为不重复的字符串数组。')
  }
  return values
}

export function requirementBindings(rows, graph, references, snapshot) {
  const ids = new Set(rows.map(row => row.id))
  for (const item of graph.sources.values()) {
    if (item.obsolete) continue
    for (const id of item.requirements) if (!ids.has(id)) throw new WorkflowError(item.id + ' 关联了不存在的需求 ' + id)
  }
  const result = rows.map(row => {
    const domains = list(row, 'domains')
    const terms = list(row, 'terms')
    const adrs = list(row, 'adrs')
    if (domains.some(id => !snapshot.index.domains.some(d => d.id === id)) ||
      terms.some(key => !snapshot.terms.has(key)) ||
      adrs.some(key => !validKey(key, true) || !snapshot.index.adrPaths[key] || snapshot.index.supersededBy[snapshot.index.adrPaths[key]])) {
      throw new WorkflowError(row.id + ' 引用了未知领域、缺失词条或无效 ADR，请核对 traceability.json。')
    }
    return { id: row.id, domains, terms, adrs }
  })
  for (const ref of references) {
    if (!ref.requirements.length && !result.some(row => !row.id)) result.push({ domains: [], terms: [], adrs: [] })
    for (const row of result.filter(row => ref.requirements.length ? ref.requirements.includes(row.id) : !row.id)) {
      const keys = validKey(ref.key, true) ? row.adrs : row.terms
      if (!keys.includes(ref.key)) keys.push(ref.key)
    }
  }
  return result
}

export function checkSharedWithdrawals(tasks, task, changes) {
  const removed = changes.filter(change => change.operation === 'remove').map(change => change.key)
  if (!removed.length) return
  for (const other of Object.values(tasks)) {
    if (other.id === task.id || other.status === 'completed') continue
    const refs = [...(other.domainBindings ?? []), ...(other.pending?.domainBindings ?? [])]
    const records = [...latestBindings(other.history).values()]
    for (const key of removed) {
      if (refs.some(ref => ref.terms.includes(key)) || records.some(row => row.key === key && row.operation !== 'remove')) {
        throw new WorkflowError(key + ' 仍被其他在途任务引用，请保留词条并复核关联。')
      }
    }
  }
}

export function validateUnitDomains(units, bindings, index) {
  const ids = new Set(bindings.map(row => row.id))
  const covered = new Set()
  for (const unit of units) {
    const requirements = list(unit, 'requirements')
    const domains = list(unit, 'domains')
    if (!requirements.length || requirements.some(id => !ids.has(id)) || domains.some(id => !index.domains.some(d => d.id === id))) {
      throw new WorkflowError(unit.id + ' 须填写有效的 requirements 和已登记的 domains。')
    }
    for (const id of requirements) covered.add(id)
  }
  for (const id of ids) {
    if (id?.startsWith('FR') && ![...covered].some(key => key === id || key.startsWith(id + '.') || id.startsWith(key + '.'))) {
      throw new WorkflowError('工作单元未覆盖需求 ' + id)
    }
  }
}
