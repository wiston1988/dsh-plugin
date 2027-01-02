import { WorkflowError } from '../store.js'
import { isProjectPath } from '../verification.js'

export const mapPath = 'aidlc/knowledge/GLOSSARY-MAP.md'
export const domainsRoot = 'aidlc/knowledge/domains'
export const glossaryPath = id => domainsRoot + '/' + id + '/GLOSSARY.md'
export const adrDirectory = id => (id === 'global' ? 'aidlc/knowledge' : domainsRoot + '/' + id) + '/adr'
export const domainId = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id) && id !== 'global'
export const managedKnowledge = path => /^aidlc\/knowledge\/(?:GLOSSARY(?:-MAP)?\.md$|(?:domains|adr)(?:\/|$))/i.test(path)

export function documentType(path) {
  if (path === mapPath) return { kind: 'map' }
  const id = path.split('/')[3]
  if (domainId(id) && path === glossaryPath(id)) return { kind: 'term', domain: id }
  const domain = path.startsWith(domainsRoot + '/') ? id : 'global'
  if (domain !== 'global' && !domainId(domain)) return
  const name = path.split('/').at(-1)
  const number = /^(?!0+-)(\d{4,})-[\p{L}\p{N}_-]+\.md$/u.exec(name)?.[1]
  if (number && path === adrDirectory(domain) + '/' + name) {
    return { kind: 'adr', domain, key: domain + '::ADR-' + number.replace(/^0+/, '').padStart(4, '0') }
  }
}

export function parseDomainMap(text, parseYaml) {
  const data = new Map()
  const blocks = text.matchAll(/^ {0,3}```(yaml|yml|json)[ \t]*\r?\n([\s\S]*?)^ {0,3}```\s*$/gm)
  for (const [, lang, body] of blocks) {
    let value
    try {
      value = lang === 'json' || !parseYaml ? JSON.parse(body) : parseYaml(body)
    } catch (error) {
      throw new WorkflowError('领域地图数据块解析失败，请核对 YAML 或使用 JSON。', { cause: error })
    }
    for (const [key, list] of Object.entries(value ?? {})) {
      if (!['domains', 'relationships'].includes(key) || data.has(key) || !Array.isArray(list)) {
        throw new WorkflowError('领域地图只接受各一份 domains 和 relationships 数组。')
      }
      data.set(key, list)
    }
  }
  if (!data.get('domains')?.length) throw new WorkflowError('请在领域地图的 yaml 或 json 代码块中登记 domains。')
  const ids = new Set()
  const nonempty = value => typeof value === 'string' && value.trim()
  const domains = data.get('domains').map(row => {
    const { id, name, description, paths = [] } = row ?? {}
    if (!domainId(id) || ids.has(id) || !nonempty(name) || !nonempty(description) || !Array.isArray(paths)
      || paths.some(path => typeof path !== 'string' || !isProjectPath(path.replace(/\/$/, '')))) {
      throw new WorkflowError('领域须有唯一小写标识、名称和职责，global 保留，paths 只填项目相对路径。请核对 ' + id)
    }
    ids.add(id)
    return { id, name, description, paths: paths.map(path => path.replace(/\/$/, '')) }
  })
  const relationships = (data.get('relationships') ?? []).map(row => {
    const { from, to, description } = row ?? {}
    if (!ids.has(from) || !ids.has(to) || from === to || !nonempty(description)) {
      throw new WorkflowError('领域关系须指向已登记的不同领域，并说明关系。')
    }
    return { from, to, description }
  })
  return { domains, relationships }
}
