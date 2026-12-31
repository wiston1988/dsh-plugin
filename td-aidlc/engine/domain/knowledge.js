import { digest, WorkflowError } from '../store.js'
import { adrDirectory, documentType, glossaryPath, mapPath, parseDomainMap } from './map.js'
import { currentAdr, replacementOf } from './adr.js'
import { glossaryTerms } from './glossary.js'

// 正文留在本次调用的内存中。传给模型的只有索引、选中的摘录和需要补读的路径。
export async function readDomainKnowledge(ctx, targetFor, signal, parseYaml) {
  const documents = new Map()
  const terms = new Map()
  const index = { map: null, domains: [], relationships: [], adrs: [], adrPaths: {}, supersededBy: {} }
  async function read(path) {
    const target = await targetFor(path)
    const file = await ctx.fs.stat(target, signal)
    if (!file) return
    if (file.type !== 'file' || file.size > 640_000) throw new WorkflowError(path + ' 必须是 640000 字节以内的普通文件。')
    const content = await ctx.fs.readText(target, signal)
    const doc = { path, ...documentType(path), content, hash: digest(content) }
    documents.set(path, doc)
    return doc
  }
  const map = await read(mapPath)
  if (map) Object.assign(index, parseDomainMap(map.content, parseYaml), { map: mapPath })
  for (const domain of index.domains) {
    const doc = await read(glossaryPath(domain.id))
    if (!doc) continue
    domain.glossary = doc.path
    for (const [key, term] of glossaryTerms(domain.id, doc.content)) terms.set(key, { ...term, path: doc.path })
  }
  for (const domain of ['global', ...index.domains.map(item => item.id)]) {
    const directory = adrDirectory(domain)
    const folder = await targetFor(directory, true)
    const info = await ctx.fs.stat(folder, signal)
    if (!info) continue
    if (info.type !== 'directory') throw new WorkflowError(directory + ' 必须是目录。')
    const entries = await ctx.fs.listDir(folder, signal)
    for (const name of entries.map(entry => entry.name).sort()) {
      const path = directory + '/' + name
      if (documentType(path)?.kind !== 'adr') continue
      const doc = await read(path)
      if (!doc || index.adrPaths[doc.key]) throw new WorkflowError('ADR 编号重复或文件已变化：' + path)
      index.adrs.push(path)
      index.adrPaths[doc.key] = path
      const old = replacementOf(path, doc.content)
      if (old) {
        if (index.supersededBy[old]) throw new WorkflowError('同一 ADR 被多次替代：' + old)
        index.supersededBy[old] = path
      }
    }
  }
  for (const path of Object.keys(index.supersededBy)) {
    if (!documents.has(path)) throw new WorkflowError('找不到被替代的 ADR：' + path)
    currentAdr(index, path)
  }
  const fingerprint = digest(JSON.stringify([...documents.values()].map(doc => [doc.path, doc.hash])))
  return { index, documents, terms, fingerprint }
}

export function selectDomainKnowledge(snapshot, scope = {}) {
  const { index, documents, terms, fingerprint } = snapshot
  const { unit, bindings = [], paths = [], text = '' } = scope
  const relevant = bindings.filter(row => !unit?.requirements?.length || !row.id || unit.requirements.some(id =>
    row.id === id || row.id.startsWith(id + '.') || id.startsWith(row.id + '.')))
  const selectedTerms = new Set(relevant.flatMap(row => row.terms ?? []))
  const selectedAdrs = new Set(relevant.flatMap(row => row.adrs ?? []))
  const direct = new Set([...(unit?.domains ?? []), ...relevant.flatMap(row => row.domains ?? [])])
  for (const key of [...selectedTerms, ...selectedAdrs]) {
    const id = key.split('::')[0]
    if (id !== 'global') direct.add(id)
  }
  for (const domain of index.domains) {
    if (domain.paths.some(root => paths.some(path => path === root || path.startsWith(root + '/') || root.startsWith(path + '/')))) direct.add(domain.id)
  }
  if (!direct.size && text) {
    for (const domain of index.domains) if (text.includes(domain.name)) direct.add(domain.id)
    for (const term of terms.values()) if (text.includes(term.name)) direct.add(term.domain)
  }
  // 多领域且归属不明时先展示地图，避免无差别发送所有正文。
  if (!direct.size && index.domains.length === 1) direct.add(index.domains[0].id)
  const related = new Set()
  for (const { from, to } of index.relationships) {
    if (direct.has(from)) related.add(to)
    if (direct.has(to)) related.add(from)
  }
  const candidates = new Map()
  const missing = [...selectedTerms].filter(key => !terms.has(key))
  for (const key of selectedAdrs) if (!index.adrPaths[key]) missing.push(key)
  for (const id of direct) if (!index.domains.some(row => row.id === id)) missing.push(id)
  function include(path, reason) {
    if (documents.has(path) && !index.supersededBy[path] && !candidates.has(path)) candidates.set(path, reason)
  }
  for (const path of index.adrs) if (documents.get(path).domain === 'global') include(path, '全局决定')
  for (const key of selectedAdrs) {
    const path = index.adrPaths[key]
    if (path) include(currentAdr(index, path), '需求引用')
  }
  for (const key of selectedTerms) include(terms.get(key)?.path, '需求引用')
  for (const [domains, reason] of [[direct, '所属领域'], [related, '直接关联领域']]) {
    for (const id of domains) {
      include(glossaryPath(id), reason)
      for (const path of index.adrs) if (documents.get(path).domain === id) include(path, reason)
    }
  }
  const excerpts = [], requiredReads = []
  let remaining = 12000
  for (const [path, reason] of candidates) {
    const doc = documents.get(path)
    const limit = Math.min(remaining, 3000)
    const truncated = doc.content.length > limit
    const requested = [...selectedTerms].filter(key => terms.get(key)?.path === path)
    const content = truncated && requested.length
      ? requested.map(key => terms.get(key).content).join('\n').slice(0, limit)
      : doc.content.slice(0, limit)
    remaining -= content.length
    if (content) excerpts.push({ path, reason, content, truncated })
    if (truncated) requiredReads.push({ path, reason })
  }
  const selected = { ...index, selectedDomains: [...direct], requiredReads }
  if (missing.length) selected.missing = missing
  if (selectedTerms.size) selected.selectedTerms = [...selectedTerms]
  if (selectedAdrs.size) selected.selectedAdrs = [...selectedAdrs].map(key => {
    const path = index.adrPaths[key]
    return path ? documentType(currentAdr(index, path)).key : key
  })
  return { index: selected, excerpts, fingerprint }
}

// 开发、重试、冲突处理和单元评审共用同一选择规则。集成时合并所有单元范围。
export function taskKnowledge(snapshot, task, unitId, options = {}) {
  const units = options.units ?? task.units ?? []
  const unit = units.find(row => row.id === unitId)
  const scopes = (task.unitScopes ?? []).filter(row => !unit || row.id === unit.id)
  const paths = options.paths ?? [...scopes.flatMap(row => [...row.paths, ...row.reads]),
    ...(task.implementation?.unitPaths ?? []).filter(row => !unit || row.id === unit.id).flatMap(row => row.paths)]
  const bindings = [...(options.bindings ?? task.domainBindings ?? [])]
  if (!unit) bindings.push({ domains: units.flatMap(row => row.domains ?? []) })
  const focus = options.text ?? task.request
  const text = task.expressDecisions?.length
    ? [focus, ...task.expressDecisions.filter(item => !item.obsolete).flatMap(item => [item.question, item.domainConflict, item.answer])].join('\n')
    : focus
  return selectDomainKnowledge(snapshot, { unit, bindings, paths, text })
}
