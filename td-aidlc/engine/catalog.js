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

export const definitions = documents('stages').map(({ meta, key, body }) => {
  const sections = Object.fromEntries(body.split(/^## /m).filter(Boolean).map(part => {
    const [title, ...lines] = part.split('\n')
    return [title, lines.join('\n').trim()]
  }))
  if (!/^\d+\.\d+$/.test(meta.id) || !/^[a-z-]+\/[a-z-]+$/.test(key) || !meta.name ||
      !meta.roles?.length || !meta.artifacts?.length || !meta.outputs?.length ||
      !sections['阶段要求'] || !sections['适用条件'] || !sections['执行方法']) {
    throw new Error('阶段定义不完整 ' + key)
  }
  return { ...meta, directory: key, sections }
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

export const scopes = Object.fromEntries(documents('scopes').sort((a, b) => a.meta.order - b.meta.order).map(({ meta, key, body }) => {
  const { id, stages: members } = meta
  if (id !== key || !Number.isSafeInteger(meta.order) || !['minimal', 'standard', 'comprehensive'].includes(meta.depth) || members.some((item, i) => !stageIds.includes(item) ||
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
