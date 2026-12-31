import { engineeringRule } from './engineering.js'

import { definitions, artifactFields } from './catalog.js'

const sections = artifactFields('headings')
const guidance = artifactFields('note')
const structured = artifactFields('structure')
const optionalArtifacts = Object.fromEntries(definitions.map(s => [s.id, s.artifacts.filter(a => a.optional).map(a => a.name)]))

export const requirementKinds = { FR: 'functional', NFR: 'non-functional' }
export const answerTag = '[Answer]:'

export function submissionFiles(stage, route) {
  if (stage.lightweight || stage.id === '3.1') return []
  const optional = optionalArtifacts[stage.id] ?? []
  return [...stage.files.map(name => ({ name, required: true })), ...optional.map(name => ({ name, required: false }))]
}

export function writingFor(stage, route) {
  return submissionFiles(stage, route).map(file => {
    const { name } = file
    let note = guidance[name] ?? '按本阶段的用途写结论、证据和适用范围。'
    if (name.endsWith('-questions.md')) {
      note = `${guidance[name] ?? '按编号记录问题及答案来源，复用已确认的答案。'} 每个答案单独一行，例如 ${answerTag} 用户选择方案 A。答案标记前请省略列表符号。没有待澄清问题时，使用 ${answerTag} 无待澄清问题，并在同一行说明依据。`
    }
    if (stage.id === '1.3' && name === 'traceability.json') {
      const example = { ids: [
        { id: 'FR1', kind: requirementKinds.FR },
        { id: 'FR1.1', kind: requirementKinds.FR, of: 'FR1' },
        { id: 'NFR1', kind: requirementKinds.NFR },
      ] }
      note = `逐项登记 requirements.md 中实际出现的 FR 和 NFR 编号。子项用 of 引用父需求。可用 domains、terms、adrs 数组补充领域标识、限定词条和有效决定。已关联至 FR/NFR 的访谈知识自动继承。示例 ${JSON.stringify(example)}`
    }
    const rule = engineeringRule(name)
    if (rule) note += rule.note
    return { ...file, headings: sections[name] ?? [], note, ...(rule?.labels && { labels: rule.labels }),
      ...(rule && name === 'unit-of-work-dependency.md' && { slices: true }) }
  })
}

export const structuredArtifacts = structured
export const documentHeadings = sections
