import { engineeringGuidance } from './engineering.js'
import { modelingRule, domainRule, designRule } from './domain/rules.js'

const sharedReview = '提交前对照本阶段产物、上游编号和实际证据检查一遍。环境或数据无法验证时写明原因，模型推断单独标注。'

import { assignment, definitions, scopes, personas } from './catalog.js'

export const playbooks = Object.fromEntries(definitions.map(({ id, questions, sections, mode }) => [id, {
  questions, mode, runWhen: sections['适用条件'],
  check: engineeringGuidance(sections['执行方法']),
}]))
const diagnosisGuidance = Object.fromEntries(definitions.map(s => [s.id, s.sections['缺陷诊断']]))

export function stageInstructions(stage, route) {
  if (stage.intake) return { mode: 'inline', roles: ['产品'], check: stage.rule, domain: domainRule }
  const { lead, support, reviewer } = assignment(stage.id, route)
  const name = id => personas.get(id).name
  return {
    ...playbooks[stage.id],
    depth: ({
      minimal: '精简记录核心验收、关键异常、直接影响和追踪依据，合并重复说明。',
      standard: '按标准模板覆盖完整验收条件、常规异常、上下游影响和需求追踪。',
      comprehensive: '逐项分析跨系统影响、异常分支和验证依据，维护完整追踪矩阵。',
    })[stage.depth],
    domain: domainRule + modelingRule + designRule,
    collaborators: scopes[route].collaborators,
    lead: name(lead), support: support.map(name), roles: [lead, ...support].map(name), reviewer,
    review: sharedReview,
    testing: scopes[route].testing,
    ...(route === 'bugfix' && diagnosisGuidance[stage.id] && { diagnosis: diagnosisGuidance[stage.id] }),
    ...(routesAfterRequirements.has(stage.id) && {
      requirements: stage.hasRequirements === false ? '以原始请求和分流证据为准，逐项登记可观察的验收目标。' : '先读已审批的 1.3 需求及适用的澄清结论、词表和 ADR，引用相关 FR、NFR 与术语。若需修改已确认的业务规则、范围或验收条件，使用 rewind_requirements 请真人确认回退，回到 1.3 重开受影响的决策。',
    }),
  }
}

const routesAfterRequirements = new Set(['1.4', '1.5', '1.6', '1.7', '2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.1'])
