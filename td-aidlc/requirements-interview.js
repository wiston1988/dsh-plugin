import { randomUUID } from 'node:crypto'
import { WorkflowError } from './store.js'

export function interviewHistory(task) {
  return task.history.filter(event => event.stage === '1.3'
    && ['需求澄清问答', '更新需求项目文档'].includes(event.type))
}

export function settledDecisions(task) {
  return new Map(interviewHistory(task).flatMap(event =>
    (event.answers ?? []).filter(answer => answer.settled)
      .map(answer => [answer.id, answer])))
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
