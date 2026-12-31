import { digest, WorkflowError } from '../store.js'

export function glossaryTerms(domain, text) {
  const names = new Map()
  const terms = new Map()
  let term
  function register(name) {
    if (!name || /::|[、,，]/u.test(name) || /^ADR-\d+$/.test(name)) throw new WorkflowError('词条或别名格式无效：' + name)
    if (names.has(name)) throw new WorkflowError(domain + ' 同名词或别名冲突：「' + name + '」同时用于「' + names.get(name) + '」和「' + term.name + '」。')
    names.set(name, term.name)
  }
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line) continue
    if (/^#+\s/u.test(line)) term = undefined
    const match = /^\*\*([^*]+)\*\*\s*[：:]\s*(.*)/u.exec(line)
    if (match) {
      const name = match[1].trim()
      const key = domain + '::' + name
      term = { key, name, domain, lines: [], aliases: [] }
      register(name)
      terms.set(key, term)
    }
    const aliases = /^避免使用[：:]\s*(.*)$/u.exec(line)
    if (aliases) {
      if (!term) throw new WorkflowError('请将别名写在相应词条后。')
      for (const name of aliases[1].split(/[，,、；;。]/u).map(s => s.trim()).filter(Boolean)) {
        if (name === '无') continue
        register(name)
        term.aliases.push(name)
      }
    }
    if (term) term.lines.push(line)
  }
  for (const item of terms.values()) {
    item.content = item.lines.join('\n')
    if (!item.content.replace(/^\*\*[^*]+\*\*\s*[：:]/u, '').replace(/^避免使用[：:].*$/gm, '').trim()) {
      throw new WorkflowError('请补充词条定义：' + item.key)
    }
    item.hash = digest(item.content)
  }
  return terms
}

export function changedTerms(domain, before, after) {
  const old = glossaryTerms(domain, before)
  const current = glossaryTerms(domain, after)
  const changes = []
  for (const key of new Set([...old.keys(), ...current.keys()])) {
    const previous = old.get(key)?.hash ?? null
    const hash = current.get(key)?.hash ?? null
    if (previous !== hash) changes.push({ key, previous, hash, operation: !hash ? 'remove' : previous ? 'update' : 'create' })
  }
  if (!changes.length) throw new WorkflowError('请按「**规范名**：定义」编辑可追溯的词条。')
  return changes
}
