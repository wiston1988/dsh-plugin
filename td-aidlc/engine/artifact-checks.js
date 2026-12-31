import { interviewFile, interviewSections, decisionGraph, interviewIssues } from './requirements-interview.js'
import { isAbsolute } from 'node:path'
import { WorkflowError } from './store.js'
import { answerTag, requirementKinds, structuredArtifacts } from './artifact-rules.js'

const headingPattern = /^ {0,3}##[ \t]+(.+?)\s*#*\s*$/gm
const listPrefix = /^(?:[-+*]|\d+[.)])[ \t]+/u

export function headings(text) {
  const outsideCode = text.replace(/(^ {0,3}```[^\n]*\n)[\s\S]*?^ {0,3}```[^\n]*$/gm, '')
  return Array.from(outsideCode.matchAll(headingPattern), match => match[1].trim())
}

function fail(name, description) {
  throw new WorkflowError(`${name}：${description}`)
}

const idPattern = /(?<![\w.])(?:FR\d+(?:\.\d+)?|NFR\d+(?:\.\d+)?|UX\d+\.\d+\.\d+|BR\d+\.\d+|U\d+)(?![\w.]\d|[\w])/g
const idsOf = text => [...new Set(text.match(idPattern) ?? [])]
const record = object => Boolean(object && typeof object === 'object' && !Array.isArray(object))

function jsonOf(name, content) {
  try {
    const value = JSON.parse(content)
    if (record(value)) return value
  } catch (error) {
    throw new WorkflowError(`${name}：JSON 格式错误，请先修正文档。`, { cause: error })
  }
  fail(name, '必须是一个 JSON 对象。')
}

function structureOf(name, content, parseYaml) {
  const blocks = [...content.matchAll(/^ {0,3}```(yaml|yml|json)\s*\n([\s\S]*?)^ {0,3}```\s*$/gm)]
  if (blocks.length !== 1) fail(name, '需要恰好一个 yaml 或 json 数据块。')
  const [, language, body] = blocks[0]
  let value
  try {
    value = language === 'json' || !parseYaml ? JSON.parse(body) : parseYaml(body)
  } catch (error) {
    throw new WorkflowError(`${name}：结构化数据块格式无效；可在 yaml 块内使用 JSON 语法。`, { cause: error })
  }
  const [key, fields] = structuredArtifacts[name]
  const rows = value?.[key]
  if (!Array.isArray(rows) || (key === 'units' && rows.length === 0)) fail(name, `需要 ${key} 数组。`)
  const rowIds = new Set()
  for (const row of rows) {
    if (!record(row) || fields.some(field => !Object.hasOwn(row, field)) || typeof row.id !== 'string' || !row.id.trim()) {
      fail(name, `${key} 条目必须包含 ${fields.join('、')} 等字段。`)
    }
    if (rowIds.has(row.id)) fail(name, `编号 ${row.id} 重复。`)
    rowIds.add(row.id)
    if (Object.hasOwn(row, 'depends_on') && (!Array.isArray(row.depends_on) || row.depends_on.some(id => typeof id !== 'string'))) {
      fail(name, `${row.id} 的 depends_on 必须是名称数组。`)
    }
    for (const field of ['entities', 'attributes', 'relationships', 'external_dependencies']) {
      if (fields.includes(field) && !Array.isArray(row[field])) fail(name, `${row.id} 的 ${field} 必须是数组。`)
    }
    if (key === 'rules' && !/^BR\d+\.\d+$/.test(row.id)) fail(name, `无效业务规则编号 ${row.id}。`)
  }
  if (key === 'units') verifyDag(name, rows)
  return rows
}

function verifyDag(name, units) {
  const all = new Map(units.map(unit => [unit.id, unit]))
  const visiting = new Set()
  const done = new Set()
  function visit(id) {
    if (!all.has(id)) fail(name, `不存在依赖单元 ${id}。`)
    if (visiting.has(id)) fail(name, `依赖图包含经过 ${id} 的循环。`)
    if (done.has(id)) return
    visiting.add(id)
    for (const dep of all.get(id).depends_on) visit(dep)
    visiting.delete(id)
    done.add(id)
  }
  for (const unit of units) {
    if (unit.kind && !['service', 'spec', 'ui', 'packaging', 'library'].includes(unit.kind)) fail(name, `${unit.id} 的类型无效。`)
    visit(unit.id)
  }
}

export function workUnits(document, parseYaml) {
  return structureOf('unit-of-work-dependency.md', document, parseYaml)
    .map(({ id, kind, depends_on, requirements, domains = [], slice, delivery, acceptance, blockedReason, migration }) =>
      ({ id, ...(kind && { kind }), dependsOn: depends_on, requirements, domains,
        slice, delivery, acceptance, ...(blockedReason !== undefined && { blockedReason }), ...(migration !== undefined && { migration }) }))
}

const demandIds = text => idsOf(text).filter(id => /^(FR|NFR)/.test(id))
const idsByPrefix = (text, prefix) => idsOf(text).filter(id => id.startsWith(prefix))
function leaf(ids) {
  return ids.filter(id => !ids.some(other => other.startsWith(id + '.')))
}

function verifyDeclaredIds(content, value) {
  const name = 'traceability.json'
  if (!Array.isArray(value.ids) || value.ids.length === 0) fail(name, '需求阶段必须给出 ids 数组。')
  const source = new Set(demandIds(content))
  if (![...source].some(id => id.startsWith('FR'))) fail('requirements.md', '至少需要一个稳定的 FR 编号。')
  const ids = new Set()
  const issues = []
  for (const [index, row] of value.ids.entries()) {
    if (!record(row) || !source.has(row.id) || ids.has(row.id)) {
      issues.push(`ids[${index}].id 重复或在正文中没有对应编号。`)
      continue
    }
    ids.add(row.id)
    const kind = row.id.startsWith('NFR') ? requirementKinds.NFR : requirementKinds.FR
    if (row.kind !== kind) issues.push(`${row.id} 应标为 ${kind}。`)
    if (row.id.includes('.') && row.of !== row.id.split('.')[0]) issues.push(`${row.id} 需要用 of 引用父需求。`)
  }
  const missing = [...source].filter(id => !ids.has(id))
  if (missing.length > 0) issues.push(`需求未加入追溯记录：${missing.join('、')}。`)
  if (issues.length) fail(name, issues.join('\n'))
}

export function requiredCoverage(stage, context) {
  const requirements = context.get('requirements.md') ?? ''
  const reqs = leaf(demandIds(requirements))
  const functional = reqs.filter(id => id.startsWith('FR'))
  const nonFunctional = reqs.filter(id => id.startsWith('NFR'))
  const ux = idsByPrefix(context.get('interaction-spec.md') ?? '', 'UX')
  if (stage === '1.5' || stage === '1.6') return functional
  if (stage === '2.1') return [...functional, ...ux]
  if (stage === '2.2') return nonFunctional
  if (stage === '2.3') {
    const ids = [...context].filter(([filename]) => filename.endsWith('-requirements.md'))
      .flatMap(([, text]) => idsByPrefix(text, 'NFR')).filter(id => id.includes('.'))
    return ids.length ? [...new Set(ids)] : nonFunctional
  }
  if (stage === '2.6') return [...functional, ...nonFunctional, ...ux]
  return []
}

function verifyCoverage(stage, value, docs, context, future) {
  const name = 'traceability.json'
  if (!Array.isArray(value.coverage)) fail(name, '需要 coverage 数组。')
  const expected = requiredCoverage(stage, context)
  if (['1.6', '2.4'].includes(stage)) {
    const requirements = new Set(demandIds(context.get('requirements.md') ?? ''))
    const references = [...docs].filter(([file]) => !file.endsWith('.json') && !file.endsWith('-questions.md'))
      .flatMap(([, text]) => demandIds(text))
    expected.push(...new Set(references.filter(id => requirements.has(id) && !expected.includes(id))))
  }
  const known = new Set([...expected, ...Array.from(context.values()).flatMap(idsOf)])
  const targets = new Set([...docs.keys(), ...Array.from(docs.values()).flatMap(idsOf)])
  const rows = new Set()
  const issues = []
  let invalidTarget = false
  for (const [index, row] of value.coverage.entries()) {
    const path = `coverage[${index}]`
    if (!record(row) || typeof row.id !== 'string' || !row.id.trim()) {
      issues.push(`${path}.id 必须填写上游编号。`)
      continue
    }
    const entry = `${path}（${row.id}）`
    if (!known.has(row.id)) {
      issues.push(`${entry}.id 在已确认的上游产物中不存在，请核对 status 返回的 expectedTraceability 和上游产物。`)
      continue
    }
    if (rows.has(row.id)) {
      issues.push(`${entry}.id 重复，同一上游编号只保留一条。`)
      continue
    }
    rows.add(row.id)
    if (!['OK', 'N/A', 'Deferred'].includes(row.status)) {
      issues.push(`${entry}.status 必须是 OK、N/A 或 Deferred。`)
      continue
    }
    if (typeof row.target !== 'string' || !row.target.trim()) {
      const expectedTarget = { OK: '本次提交的文件名或受支持的编号', 'N/A': '不适用原因', Deferred: '后续阶段编号' }
      issues.push(`${entry}.target 必须填写${expectedTarget[row.status]}。`)
      continue
    }
    if (row.status === 'Deferred' && !future.includes(row.target)) {
      const available = future.length ? `可选后续阶段为 ${future.join('、')}` : '当前路线没有可延后的阶段'
      issues.push(`${entry}.target 中的阶段「${row.target}」无效，${available}。只填阶段编号，已完成事项和延后原因写入正文。`)
    }
    if (row.status === 'OK') {
      const destination = row.target.split(/[\s,，、]+/).filter(Boolean)
      const invalid = [...new Set(destination.filter(id => !targets.has(id)))]
      if (!destination.length || invalid.length) {
        const detail = invalid.length ? `无法识别 ${invalid.map(id => `「${id}」`).join('、')}` : '没有有效目标'
        issues.push(`${entry}.target ${detail}。`)
        invalidTarget = true
      }
    }
  }
  const missing = expected.filter(id => !rows.has(id))
  if (missing.length) issues.push(`缺少上游追溯：${missing.join('、')}。请为每个编号补一条 coverage。`)
  if (invalidTarget) {
    const filenames = [...docs.keys()].filter(file => file !== name)
    const options = filenames.length ? `本次可直接引用的产物文件有 ${filenames.map(file => `「${file}」`).join('、')}。` : ''
    issues.push(`OK 的 target 可填本次提交的文件名，或产物正文中受支持的编号。自定义组件或决策编号请改用所在文件名。${options}`)
  }
  if (issues.length) fail(name, `追溯校验未通过。\n${issues.map(issue => `- ${issue}`).join('\n')}`)
}

export function verifyInterview(name, text, graph) {
  const sections = interviewSections(text)
  const analysis = sections.get('需求分析') ?? []
  const record = sections.get('澄清记录') ?? []
  const review = sections.get('完整性检查') ?? []
  const issues = []
  const substantive = line => line && !/^(?:#+\s|无$|完成$|待补充|待核对)/u.test(line)
  if (!analysis.some(substantive)) issues.push('请在需求分析中说明范围、已查证事实和决策分支。')
  issues.push(...interviewIssues(graph))
  if (!graph.nodes.size && !record.some(line => /^\[Answer\]:\s*无待澄清问题[，。；：, ]+[^\s。，；：]+/u.test(line))) {
    issues.push('澄清记录请用「### Q1 问题」逐题记录。无需提问时写「[Answer]: 无待澄清问题，」并说明依据。')
  }
  const open = review.filter(line => /^未决事项[：:]/u.test(line))
  if (open.length !== 1 || !/^未决事项[：:]\s*无[。.]?$/u.test(open[0])) {
    issues.push('请先处理未决事项，全部解决后在完整性检查中独立写一行「未决事项：无」。')
  }
  if (!review.some(line => !open.includes(line) && substantive(line))) {
    issues.push('完整性检查需说明已核对的分支、冲突和假设。')
  }
  if (issues.length) fail(name, issues.join('\n'))
}

export function verifyAnswers(name, content) {
  const lines = content.split(/\r?\n/u)
  const misplaced = []
  const empty = []
  let count = 0
  for (const [index, line] of lines.entries()) {
    const text = line.trimStart()
    if (listPrefix.test(text) && text.replace(listPrefix, '').startsWith(answerTag)) {
      misplaced.push(index + 1)
      continue
    }
    if (!text.startsWith(answerTag)) continue
    count += 1
    const value = text.slice(answerTag.length).trim()
    const next = lines[index + 1] ?? ''
    if (!value && (!/^[^#\s\[]/u.test(next) || next.replace(listPrefix, '').startsWith(answerTag))) {
      empty.push(index + 1)
    }
  }
  const issues = []
  if (misplaced.length) issues.push(`第 ${misplaced.join('、')} 行的 ${answerTag} 前有列表符号，请将答案写成独立一行。`)
  if (empty.length) issues.push(`第 ${empty.join('、')} 行的 ${answerTag} 缺少答案，请在标记后填写。`)
  if (!count && !misplaced.length) issues.push(`缺少 ${answerTag}。请填写真人答案，或用 ${answerTag} 说明没有待澄清问题的依据。`)
  if (issues.length) fail(name, issues.join('\n'))
}

export function submissionDocumentIssues({ stage, docs, rules, context, future, parseYaml, graph }) {
  const index = new Map(docs.map(doc => [doc.name, doc.content]))
  const issues = []
  const check = validate => {
    try {
      validate()
    } catch (error) {
      if (!(error instanceof WorkflowError)) throw error
      issues.push(error)
    }
  }
  for (const [name, content] of index) {
    const required = rules.find(rule => rule.name === name)?.headings ?? []
    if (required.length) {
      const present = new Set(headings(content))
      const missing = required.filter(heading => !present.has(heading))
      if (missing.length) issues.push(new WorkflowError(`${name}：缺少二级章节：${missing.join('、')}。`))
    }
    if (Object.hasOwn(structuredArtifacts, name)) check(() => structureOf(name, content, parseYaml))
    if (name.endsWith('-questions.md')) check(() => verifyAnswers(name, content))
    if (name === interviewFile) check(() => verifyInterview(name, content, graph ?? decisionGraph(content)))
    if (name.endsWith('.json')) {
      check(() => {
        const value = jsonOf(name, content)
        if (name === 'traceability.json') {
          if (stage !== '1.3') verifyCoverage(stage, value, index, context, future)
          else if (index.has('requirements.md')) verifyDeclaredIds(index.get('requirements.md'), value)
          else if (!Array.isArray(value.ids) || !value.ids.length) fail(name, '需求阶段必须给出 ids 数组。')
        }
        if (name === 'source-manifest.json' && (!Array.isArray(value.files) || value.files.some(file =>
          !record(file) || typeof file.path !== 'string' || !file.path.trim() || isAbsolute(file.path)
          || file.path.split(/[\\/]/).includes('..') || !['created', 'modified', 'deleted'].includes(file.operation)))) {
          fail(name, 'files 必须记录仓库内的相对路径及有效变更类型。')
        }
      })
    }
  }
  return issues
}
