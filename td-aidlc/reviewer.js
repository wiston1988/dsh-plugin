import { randomUUID } from 'node:crypto'
import { WorkflowError } from './store.js'

const eligible = new Set(['1.3', '1.4', '1.5', '1.6', '1.7', '2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7'])
const productStages = new Set(['1.3', '1.4'])
const outputSchema = {
  type: 'object',
  properties: {
    findings: {
      type: 'array', items: {
        type: 'object',
        properties: {
          artifact: { type: 'string' },
          severity: { type: 'string', enum: ['blocking', 'advisory'] },
          finding: { type: 'string' },
          remedy: { type: 'string' },
        },
        required: ['artifact', 'severity', 'finding', 'remedy'],
        additionalProperties: false,
      },
    },
  },
  required: ['findings'],
  additionalProperties: false,
}

export function createReviewer(ctx) {
  const reviewAgents = new Set()
  function denial(execution) {
    if (reviewAgents.has(execution.agent?.session.id) && !['structured_output', 'run_code'].includes(execution.name)) {
      return '文档评审仅使用收到的材料与结构化结果工具。'
    }
  }

  async function review(stage, docs, exec) {
    if (!eligible.has(stage.id)) return null
    const subagents = ctx.get('subagents')
    if (!subagents?.getProvider('spawn')) return { state: '未启用独立评审', findings: [] }
    const material = docs.map(doc => `文件：${doc.name}\n${doc.content}`).join('\n\n')
    if (material.length > 90_000) return { state: '产物超出本次独立评审的材料限额', findings: [] }
    const childId = randomUUID()
    let activation
    let drain
    const stop = () => {
      drain ??= activation?.dispose().catch(error => {
        ctx.logger.warn('文档评审取消失败\n%s', error instanceof Error ? error.stack : String(error))
      })
    }
    reviewAgents.add(childId)
    try {
      const focus = productStages.has(stage.id) ? '产品评审。核对业务目标、角色、范围、交互和验收条件。'
        : '架构评审。核对组件边界、契约、依赖、变更范围、追溯和验证证据。'
      const prompt = `你负责独立${focus}检查 ${stage.id} ${stage.name} 的本次产物。只审阅提供的材料，列出可定位的问题、影响和修改办法。blocking 仅用于有明确证据的需求冲突、错误追溯、缺失强制验证或无法实施的设计。一般改进建议用 advisory。引用 traceability.json 时按现有协议建议修正。status 可用 OK、N/A 或 Deferred。若部分工作由后续阶段承接，用 Deferred 和单独的阶段编号作 target，将本阶段已完成内容及剩余事项写入正文。用中文写评审意见，最后调用 structured_output 提交 findings。没有问题就提交空数组。\n\n${material}`
      activation = await subagents.startActivation({
        childId, parent: exec.agent, provider: 'spawn', delivery: 'caller', label: `评审 ${stage.id} ${stage.name}`,
        maxDepth: subagents.resolveMaxDepth(), signal: exec.signal, outputSchema, prompt: [{ type: 'text', text: prompt }],
      })
      exec.signal.addEventListener('abort', stop, { once: true })
      if (exec.signal.aborted) stop()
      const result = await activation.result
      exec.signal.throwIfAborted()
      if (result.stopReason !== 'completed' || !Array.isArray(result.structured?.findings)) {
        throw new WorkflowError('独立评审没有返回符合格式的结论。')
      }
      const findings = result.structured.findings.map((entry, index) => ({ id: `R-${index + 1}`, ...entry }))
      return { state: '独立评审已完成', findings }
    } catch (error) {
      exec.signal.throwIfAborted()
      ctx.logger.warn('文档评审执行失败\n%s', error instanceof Error ? error.stack : String(error))
      return { state: '独立评审未取得有效结果', findings: [] }
    } finally {
      exec.signal.removeEventListener('abort', stop)
      await drain
      reviewAgents.delete(childId)
    }
  }

  return { denial, review }
}

export function renderReview({ state, findings }) {
  const lines = findings.flatMap(entry => [
    `### ${entry.id} ${entry.severity === 'blocking' ? '阻断' : '建议'}`,
    `- 文件：${entry.artifact}`,
    `- 问题：${entry.finding}`,
    `- 处理：${entry.remedy}`,
    '',
  ])
  return ['# 阶段评审记录', '', state, '', ...lines].join('\n')
}
