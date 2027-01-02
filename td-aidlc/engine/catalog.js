import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative, sep } from 'node:path'

const root = fileURLToPath(new URL('../methodology/', import.meta.url))

// 插件自带的 Markdown 使用 JSON 格式的前置元数据，无需依赖宿主的 YAML 解析器。
function document(path) {
  const text = readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')
  const match = /^---\n([\s\S]+?)\n---\n\n# [^\n]+\n+([\s\S]+)$/.exec(text)
  if (!match) throw new Error('方法论文件格式错误 ' + path)
  return { meta: JSON.parse(match[1]), body: match[2].trim() }
}

function documents(folder) {
  return readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
    .map(entry => {
      const path = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')
      return { ...document(path), key: path.slice(folder.length + 1, -3) }
    }).sort((a, b) => a.meta.id.localeCompare(b.meta.id, 'en', { numeric: true }))
}

export const depths = ['minimal', 'standard', 'comprehensive']
export const personas = new Map()
for (const file of readdirSync(join(root, 'agents'))) {
  if (!file.endsWith('.md')) continue
  const id = file.slice(0, -3)
  const body = readFileSync(join(root, 'agents', file), 'utf8').trim()
  const name = /^# (.+)$/m.exec(body)?.[1]
  if (!/^[a-z-]+$/.test(id) || !name || [...personas.values()].some(role => role.name === name)) throw new Error('角色定义无效 ' + file)
  personas.set(id, { name, body })
}

export function validateAssignment(meta) {
  const { lead, support, reviewer, knowledge, mode } = meta
  const invalid = () => { throw new Error('阶段分工或专题无效 ' + meta.id) }
  if (!Array.isArray(support) || !['inline', 'pipeline', 'subagent'].includes(mode) ||
      new Set([lead, ...support]).size !== support.length + 1) invalid()
  if (reviewer && (!['advisory', 'adversarial'].includes(reviewer.type) || !Number.isSafeInteger(reviewer.maxIterations) ||
      reviewer.maxIterations < 1 || !meta.artifacts.some(a => a.name === reviewer.artifact))) invalid()
  if (reviewer && (!Array.isArray(reviewer.related) ||
      new Set([reviewer.artifact, ...reviewer.related]).size !== reviewer.related.length + 1 ||
      reviewer.related.some(name => !meta.artifacts.some(a => !a.optional && a.name === name)))) invalid()
  if (meta.summaryConfirmation !== undefined && (meta.summaryConfirmation !== true ||
      meta.artifacts.filter(a => !a.optional && a.name.endsWith('-questions.md')).length !== 1)) invalid()
  const members = new Set([lead, ...support, ...(reviewer ? [reviewer.role] : [])])
  if (Object.keys(knowledge ?? {}).length !== members.size) invalid()
  for (const member of members) {
    const topics = knowledge[member]
    if (!personas.has(member) || !topics || Object.keys(topics).length !== depths.length ||
        !depths.every(d => Array.isArray(topics[d]) && topics[d].every(t => typeof t === 'string' && /^[a-z-]+$/.test(t)))) invalid()
    const all = depths.flatMap(d => topics[d])
    if (all.length !== new Set(all).size) invalid()
  }
}

export const definitions = documents('stages').map(({ meta, key, body }) => {
  const sections = Object.fromEntries(body.split(/^## /m).filter(Boolean).map(part => {
    const [title, ...lines] = part.split('\n')
    return [title, lines.join('\n').trim()]
  }))
  if (!/^\d+\.\d+$/.test(meta.id) || !/^[a-z-]+\/[a-z-]+$/.test(key) || !meta.name ||
      !meta.artifacts?.length || !meta.outputs?.length ||
      !sections['阶段要求'] || !sections['适用条件'] || !sections['执行方法'] || !sections['分步手册']) {
    throw new Error('阶段定义不完整 ' + key)
  }
  validateAssignment(meta)
  return { ...meta, directory: key, sections, manual: '# ' + meta.id + ' ' + meta.name + '\n\n' + body }
})

export const stageIds = definitions.map(s => s.id)
export const mandatory = definitions.filter(s => s.core).map(s => s.id)
const outputs = definitions.flatMap(s => s.outputs)
if (new Set(stageIds).size !== definitions.length || new Set(outputs).size !== outputs.length ||
    new Set(definitions.map(s => s.directory.split('/').at(-1))).size !== definitions.length ||
    !['2.5', '2.6', '2.7'].every(id => mandatory.includes(id))) throw new Error('阶段编号、命令、业务产出重复或缺少必选阶段')

export function stageFields(field) {
  return Object.fromEntries(definitions.filter(s => s[field] !== undefined).map(s => [s.id, s[field]]))
}

export const stages = definitions.map(s => {
  const { id, directory, name, gate, optional } = s
  if (s.inputs?.some(input => !definitions.slice(0, stageIds.indexOf(id)).some(d => d.outputs.includes(input))) ||
      s.firstUse?.some(next => stageIds.indexOf(next) <= stageIds.indexOf(id)) ||
      s.artifacts.some(file => !/^[\p{L}\d.-]+\.(?:md|json|html)$/u.test(file.name)) ||
      new Set(s.artifacts.map(file => file.name)).size !== s.artifacts.length) {
    throw new Error('阶段输入、依赖顺序或产物名无效 ' + id)
  }
  return { id, directory, name, rule: s.sections['阶段要求'], ...(gate && { gate }), ...(optional && { optional }),
    files: s.artifacts.filter(file => !file.optional).map(file => file.name) }
})

export function stageSkillName(stage) {
  return 'td-aidlc-' + stage.directory.split('/').at(-1)
}

export const scopes = Object.fromEntries(documents('scopes').sort((a, b) => a.meta.order - b.meta.order).map(({ meta, key, body }) => {
  const { id, stages: members } = meta
  if (typeof meta.summaryConfirmation !== 'boolean' || id !== key || !Number.isSafeInteger(meta.order) || !depths.includes(meta.depth) || !['none', 'advisory', 'adversarial'].includes(meta.reviewCap) || members.some((item, i) => !stageIds.includes(item) ||
      i && stageIds.indexOf(members[i - 1]) >= stageIds.indexOf(item)) || mandatory.some(item => !members.includes(item))) {
    throw new Error('路线阶段无效 ' + key)
  }
  return [id, { ...meta, testing: body }]
}))

export const defaults = Object.fromEntries(Object.entries(scopes).map(([id, scope]) => [id, scope.stages]))
const artifacts = [...document('artifacts/common.md').meta.artifacts, ...definitions.flatMap(s => s.artifacts)]
export function artifactFields(key) {
  return Object.fromEntries(artifacts.filter(a => a[key] !== undefined).map(a => [a.name, a[key]]))
}

export const stageById = new Map(definitions.map(stage => [stage.id, stage]))

export function assignment(id, route, collaborators = scopes[route]?.collaborators) {
  const { lead, support, reviewer, mode } = stageById.get(id)
  const cap = scopes[route]?.reviewCap
  const review = !reviewer || cap === 'none' ? null : cap === 'advisory'
    ? { ...reviewer, type: 'advisory', maxIterations: 1 } : reviewer
  return { lead, mode, support: collaborators ? support : [], reviewer: review }
}

// 轻量交付复用正式阶段，但提交的文件和实际评审时机不同。
export function stageAssignment(stage, task) {
  const result = assignment(stage.id, task.route)
  if (stage.lightweight && result.reviewer) {
    const folded = stage.id === '2.7' && task.plan.fold?.some(row => row.from === '3.1')
    const artifact = folded ? 'test-results.md' : stage.id === '2.6'
      ? task.route === 'bugfix' ? 'bugfix-report.md' : 'change-summary.md' : null
    result.reviewer = artifact ? { ...result.reviewer, artifact, related: folded ? ['发布计划.md'] : [] } : null
  }
  return result
}
