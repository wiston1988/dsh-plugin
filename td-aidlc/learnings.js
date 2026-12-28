import { join } from 'node:path'
import { digest, WorkflowError } from './store.js'

const root = join('aidlc', 'memory')
export const projectGlossary = join(root, 'GLOSSARY.md')
export const projectAdrDirectory = join(root, 'adr')
export const projectKnowledgeStages = new Set(['1.3', '1.4', '1.5', '2.5'])
const adrFilename = /^\d{4,}-[\p{L}\p{N}_-]+\.md$/u
const scopes = ['project', 'team']
export const topics = ['通用约定', '测试约定', '禁止事项']
export const observationTopics = ['解释', '偏离', '取舍', '待确认问题']
const headerPattern = /^ {0,3}(#{1,2})[ \t]+(.+?)\s*#*\s*$/
const fencePattern = /^ {0,3}(`{3,}|~{3,})(.*)$/
const rulePattern = /^(?:<!-- td-aidlc-learning: ([\dTZ:.\-]+)(?: (\d+\.\d+) [\da-f-]+)? -->\n)?[-*+] +([^\s].*(?:\n {2}[^\n]*)*)$/gmu

export function learningDraft(input) {
  if (typeof input?.text !== 'string' || !input.text.trim() || input.text.trim().length > 1800
    || !topics.includes(input.topic)) {
    throw new WorkflowError('请提供 1800 字以内的长期做法，并选择适用的话题。')
  }
  return { text: input.text.trim(), topic: input.topic }
}

export function stageMemoryPath(task, stage) {
  return join('aidlc', 'intents', task.intentDirectory, stage.directory, 'memory.md')
}

export async function stageMemory(ctx, targetFor, workspace, path, exec, observation) {
  const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
  const template = ['# 阶段观察', ...observationTopics.map(topic => `## ${topic}`), ''].join('\n\n')
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const target = await targetFor(ctx, workspace, path, exec.signal)
    const existing = await ctx.fs.stat(target, exec.signal)
    if (existing && existing.type !== 'file') throw new WorkflowError(`阶段观察 ${path} 必须是普通文件。`)
    if (existing && !observation) return
    let content = existing ? await ctx.fs.readText(target, exec.signal) : template
    if (observation) {
      const heading = `## ${observation.topic}\n`
      const start = content.indexOf(heading)
      if (start === -1) throw new WorkflowError(`阶段观察 ${path} 缺少「${observation.topic}」标题。`)
      const next = content.indexOf('\n## ', start + heading.length)
      const end = next === -1 ? content.length : next
      const note = observation.text.replace(/\r?\n/g, '\n  ')
      const section = content.slice(start, end)
      if (section.split(/\n- [\dTZ:.\-]+ — /u).slice(1).some(entry => entry.trimEnd() === note)) return
      content = `${content.slice(0, end).trimEnd()}\n\n- ${new Date().toISOString()} — ${note}\n\n${content.slice(end).replace(/^\n+/, '')}`
    }
    const expected = existing ? { kind: 'replaceIfVersion', version: existing.version } : { kind: 'createIfAbsent' }
    try {
      await ctx.fs.writeText(target, content, expected, exec.signal, policy)
      return
    } catch (error) {
      if (!['FS_NOT_OBSERVED', 'FS_STALE_VERSION'].includes(error?.code)) throw error
      ctx.logger.warn('写入阶段观察时文件已变更\n%s', error instanceof Error ? error.stack : String(error))
    }
  }
  throw new WorkflowError(`阶段观察 ${path} 正在被其他操作修改，请重新提交。`)
}

function markdownSections(lines) {
  const sections = []
  let section
  let fence
  for (const [index, line] of lines.entries()) {
    const marker = fencePattern.exec(line)
    if (fence) {
      if (marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined
      continue
    }
    if (marker) {
      fence = marker[1]
      section?.lines.push('')
      continue
    }
    const heading = headerPattern.exec(line)
    if (heading) {
      if (section) section.end = index
      const topic = heading[2].trim()
      section = heading[1] === '##' && topics.includes(topic) ? { topic, end: lines.length, lines: [] } : undefined
      if (section) sections.push(section)
    } else {
      section?.lines.push(line)
    }
  }
  return { sections, openFence: Boolean(fence) }
}

async function readMarkdown(ctx, target, scope, signal) {
  const info = await ctx.fs.stat(target, signal)
  if (info && info.type !== 'file') throw new WorkflowError(`经验文件 ${scope}.md 必须是普通文件。`)
  const text = info ? await ctx.fs.readText(target, signal) : ''
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const { sections, openFence } = markdownSections(lines)
  const records = sections.flatMap(({ topic, lines: body }) => Array.from(body.join('\n').matchAll(rulePattern), match => {
    const [, at = '', stage, content] = match
    const draft = learningDraft({ text: content.replace(/\n {2}/g, '\n'), topic })
    return { ...draft, id: digest(JSON.stringify(draft)), scope, at, ...(stage === undefined ? {} : { stage }) }
  }))
  return { info, lines, sections, records, openFence }
}

export async function readLearnings(ctx, targetFor, workspace, signal) {
  const all = []
  for (const scope of scopes) {
    const target = await targetFor(ctx, workspace, join(root, `${scope}.md`), signal)
    const { records } = await readMarkdown(ctx, target, scope, signal)
    all.push(...records)
  }
  // 同一约定同时保存在项目和团队范围时，以团队记录为准。
  return [...new Map(all.map(record => [record.id, record])).values()].sort((a, b) => b.at.localeCompare(a.at))
}

export function isProjectAdr(path) {
  return path.startsWith(projectAdrDirectory + '/') && adrFilename.test(path.slice(projectAdrDirectory.length + 1))
}

export async function readProjectKnowledge(ctx, targetFor, workspace, signal) {
  const glossary = await targetFor(ctx, workspace, projectGlossary, signal)
  const glossaryInfo = await ctx.fs.stat(glossary, signal)
  if (glossaryInfo && glossaryInfo.type !== 'file') throw new WorkflowError(`${projectGlossary} 必须是普通文件。`)
  const adrDirectory = await targetFor(ctx, workspace, projectAdrDirectory, signal)
  const adrInfo = await ctx.fs.stat(adrDirectory, signal)
  if (adrInfo && adrInfo.type !== 'directory') throw new WorkflowError(`${projectAdrDirectory} 必须是目录。`)
  const entries = adrInfo ? await ctx.fs.listDir(adrDirectory, signal) : []
  return {
    glossary: glossaryInfo ? projectGlossary : null,
    adrs: entries.filter(entry => entry.type === 'file' && adrFilename.test(entry.name))
      .map(entry => join(projectAdrDirectory, entry.name)).sort(),
  }
}

export async function saveLearning(ctx, targetFor, workspace, draft, scope, exec, origin) {
  if (!scopes.includes(scope)) throw new WorkflowError('请选择项目或团队范围。')
  draft = { ...draft, text: draft.text.replace(/\r\n/g, '\n') }
  const id = digest(JSON.stringify(draft))
  const path = join(root, `${scope}.md`)
  const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
  const at = new Date().toISOString()
  const provenance = origin ? ` ${origin.stage} ${origin.sourceTask}` : ''
  const entry = [`<!-- td-aidlc-learning: ${at}${provenance} -->`, `- ${draft.text.replaceAll('\n', '\n  ')}`]
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const target = await targetFor(ctx, workspace, path, exec.signal)
    const { info, lines, sections, records, openFence } = await readMarkdown(ctx, target, scope, exec.signal)
    if (records.some(record => record.id === id)) return { id, path, created: false }
    const section = sections.find(item => item.topic === draft.topic)
    const end = section?.end ?? lines.length
    if (openFence && end === lines.length) throw new WorkflowError(`经验文件 ${path} 有未闭合的代码块。`)
    let index = end
    while (index > 0 && !lines[index - 1].trim()) index -= 1
    const insertion = [...(index ? [''] : []), ...(section ? [] : [`## ${draft.topic}`, '']), ...entry]
    if (index === end) insertion.push('')
    lines.splice(index, 0, ...insertion)
    const expected = info ? { kind: 'replaceIfVersion', version: info.version } : { kind: 'createIfAbsent' }
    try {
      await ctx.fs.writeText(target, lines.join('\n'), expected, exec.signal, policy)
      return { id, path, created: true }
    } catch (error) {
      if (!['FS_NOT_OBSERVED', 'FS_STALE_VERSION'].includes(error?.code)) throw error
      ctx.logger.warn('写入经验时文件已变更\n%s', error instanceof Error ? error.stack : String(error))
    }
  }
  throw new WorkflowError(`经验文件 ${path} 正在被其他操作修改，请重新提交。`)
}
