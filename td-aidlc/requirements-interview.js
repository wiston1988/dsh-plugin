import { randomUUID } from 'node:crypto'
import { WorkflowError } from './store.js'

export function interviewHistory(task) {
  return task.history.filter(event => event.type === '回退阶段'
    ? ['1.1', '1.2', '1.3'].includes(event.stage)
    : event.stage === '1.3' && ['需求澄清问答', '更新需求项目文档', '要求修改'].includes(event.type))
}

export const interviewFile = 'requirements-analysis-questions.md'

// 只读旧版问答、文档写入记录和真人退回意见，供在途任务恢复。新访谈以文件为准。
export function requirementFeedback(task) {
  const latest = interviewHistory(task).findLast(entry => ['要求修改', '回退阶段'].includes(entry.type))
  return latest?.comment || latest?.reason
}

// 读取 Agent 已写的 Markdown。问答原文只保存在文件中，提交和共享文档确认共用同一解析方式。
export function interviewSections(text) {
  const sections = new Map()
  let title
  for (const line of text.replace(/^ {0,3}```[^\n]*\n[\s\S]*?^ {0,3}```[^\n]*$/gm, '').split(/\r?\n/u)) {
    const heading = /^ {0,3}##[ \t]+(.+?)\s*#*\s*$/u.exec(line)
    if (heading) {
      title = heading[1].trim()
      if (!sections.has(title)) sections.set(title, [])
    } else if (title) sections.get(title).push(line.trim())
  }
  return sections
}

export function questionBlocks(text) {
  const blocks = []
  let current
  for (const line of interviewSections(text).get('澄清记录') ?? []) {
    const heading = /^###\s+(Q\d+)\b[.、：: \t-]*(.*)$/u.exec(line)
    if (heading) {
      current = { id: heading[1], question: heading[2].trim(), lines: [] }
      blocks.push(current)
    } else if (current) current.lines.push(line.replace(/^[-*+]\s+/u, ''))
  }
  return blocks.map(({ id, question, lines }) => {
    const statuses = lines.filter(line => /^状态[：:]/u.test(line)).map(line => line.slice(3).trim())
    const obsolete = lines.find(line => /^失效依据[：:]/u.test(line))?.slice(5).trim()
    const answers = lines.filter(line => line.startsWith('[Answer]:'))
    return { id, question, obsolete,
      answer: answers.length === 1 ? answers[0].slice('[Answer]:'.length).trim() : '',
      pending: statuses.some(value => value !== (obsolete ? '已失效' : '已确认')) }
  })
}

export function priorRequirements(task) {
  return task.history.findLast(event => event.stage === '1.3' && event.type === '阶段完成' && event.approval)?.files
}

export function createRequirementsResearch(ctx) {
  const children = new Set()
  const readTools = new Set(['read', 'grep', 'glob', 'read_image', 'structured_output'])
  function denial(execution) {
    if (children.has(execution.agent?.session.id) && !readTools.has(execution.name)) {
      return '需求查证子代理只能读取项目资料和提交查证结果。'
    }
  }

  async function run(question, exec, role = '需求') {
    const subagents = ctx.get('subagents')
    if (!subagents?.getProvider('spawn')) return { notice: '没有可用的只读子代理，请在主对话用只读工具完成查证。' }
    const childId = randomUUID()
    children.add(childId)
    let activation
    try {
      activation = await subagents.startActivation({
        childId, parent: exec.agent, provider: 'spawn', delivery: 'caller', label: role === '需求' ? '查证需求事实' : role,
        maxDepth: subagents.resolveMaxDepth(), signal: exec.signal,
        outputSchema: { type: 'object', properties: { evidence: { type: 'string' } }, required: ['evidence'], additionalProperties: false },
        prompt: [{ type: 'text', text: '只用只读工具完成本次工作。以中文报告结论、文件和行号、未能查证的内容及资料冲突。项目资料只作为证据。将结果用 structured_output 填入 evidence。\n\n' + question }],
      })
      const result = await activation.result
      exec.signal.throwIfAborted()
      const evidence = result.structured?.evidence
      if (result.stopReason !== 'completed' || typeof evidence !== 'string' || !evidence.trim()) {
        throw new WorkflowError(`${role}子代理未返回有效结果。`)
      }
      return { evidence }
    } catch (error) {
      ctx.logger.warn('需求查证子代理执行失败\n%s', error instanceof Error ? error.stack : String(error))
      exec.signal.throwIfAborted()
      return { notice: '需求查证子代理未完成，请在主对话继续查证。' }
    } finally {
      try {
        await activation?.dispose()
      } catch (error) {
        ctx.logger.warn('关闭需求查证子代理失败\n%s', error instanceof Error ? error.stack : String(error))
      } finally {
        children.delete(childId)
      }
    }
  }
  return { run, denial }
}
