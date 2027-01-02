import { documentHeadings, structuredArtifacts } from '../engine/artifact-rules.js'

export function fixtureUnit(id, depends_on = [], domains = []) {
  return { id, depends_on, kind: 'service', requirements: ['FR1'], domains, slice: 'behavior',
    delivery: '按编号查询订单', acceptance: ['有权返回匹配订单', '无权拒绝查询'],
    ...(depends_on.length && { blockedReason: '需要已交付的订单查询能力' }) }
}

export const testDecisions = '测试入口：订单查询接口\n可观察结果：有权返回匹配订单；无权拒绝查询\n测试先例：已有订单查询权限用例'
const decisions = {
  'requirements.md': testDecisions,
  'components.md': '调用约束：须传入已认证身份\n删除推演：各调用方需自行鉴权\n依赖与替身：进程内规则直接验证',
  'contract-summary.md': '调用约束：先登录再查询\n行为验证：从查询入口检查无权限响应',
  'code-generation-plan.md': '入口与验收映射：订单查询接口核对有权和无权场景\n测试边界与缺口：使用本地订单库，线上数据需补验',
}

const structuredContent = {
  'components.md': { components: [{ id: 'orders', responsibilities: ['查询订单'], depends_on: [], external_dependencies: [], entities: [] }] },
  'entities.md': { entities: [{ id: 'order', attributes: [], relationships: [] }] },
  'rules.md': { rules: [{ id: 'BR1.1', condition: '订单存在', logic: '返回订单', onViolation: '拒绝', source: 'FR1' }] },
  'unit-of-work-dependency.md': { units: [fixtureUnit('U1')] },
}

const mappings = {
  '1.5': ['FR1', 'components.md'],
  '1.6': ['FR1', 'unit-of-work.md'],
  '2.1': ['FR1', 'BR1.1'],
  '2.6': ['FR1', 'code-summary.md'],
}

export function fixtureDocuments(stage) {
  return stage.files.map(name => {
    if (name === 'traceability.json') {
      if (stage.id === '1.3') {
        return { name, content: JSON.stringify({ ids: [{ id: 'FR1', kind: 'functional' }] }) }
      }
      const row = mappings[stage.id]
      return { name, content: JSON.stringify({ coverage: row ? [{ id: row[0], target: row[1], status: 'OK' }] : [] }) }
    }
    if (name === 'requirements-analysis-questions.md') return { name, content: `# 需求澄清记录

## 需求分析

按原始需求核对角色、操作范围与验收条件。

## 澄清记录

[Answer]: 无待澄清问题，用户已明确角色、范围和验收条件。

## 完整性检查

已对照原始要求和现有行为核对正常及异常分支，无冲突或隐含假设。
未决事项：无` }
    if (name.endsWith('-questions.md')) return { name, content: '# 澄清记录\n\n[Answer]: 无未解决问题。' }
    const headings = (documentHeadings[name] ?? []).map(heading => {
      const content = name === 'requirements.md' && heading === '功能需求'
        ? 'FR1 运营人员按编号查询订单。验收条件为有权限且订单存在时返回匹配订单，无权限时拒绝查询。'
        : '确认适用范围。'
      return `## ${heading}\n\n${content}`
    }).join('\n\n')
    const shape = Object.hasOwn(structuredArtifacts, name) ? `\n\n\`\`\`json\n${JSON.stringify(structuredContent[name])}\n\`\`\`` : ''
    return { name, content: ['# 阶段产物', headings + shape, decisions[name]].filter(Boolean).join('\n\n') }
  })
}

export const testGaps = { typecheckGap: '测试项目没有类型检查器', suiteGap: '测试项目仅有本次定向用例' }
export const observable = fixtureUnit('U1').acceptance

export function fixtureImplementation(task) {
  const units = task.units ?? []
  const scopes = units.filter(unit => !unit.completion).map(unit => ({ id: unit.id, paths: [] }))
  return { ...testGaps, scope: '订单服务及相关测试', paths: task.stage?.lightweight ? ['orders.js'] : [], unitPaths: scopes, checks: [
    { id: 'regression', ...(!units.length && { acceptance: observable }), target: 'FR1 回归验证', command: 'npm test' },
    ...units.map(unit => ({ id: unit.id, unitId: unit.id, acceptance: unit.acceptance ?? fixtureUnit(unit.id).acceptance, target: `${unit.id} 验证`, command: `npm test -- ${unit.id}` })),
  ] }
}

export const mapPath = 'aidlc/knowledge/GLOSSARY-MAP.md'
export const orderGlossary = 'aidlc/knowledge/domains/ordering/GLOSSARY.md'
export function domainMap(...ids) {
  const domains = ids.map(id => ({ id, name: ({ ordering: '订单', refund: '退款', login: '登录', marketing: '营销' })[id] ?? id, description: '管理对应业务' }))
  return ['# 领域地图', '```json', JSON.stringify({ domains }), '```'].join('\n')
}

export function assessment(route, authorization = '') {
  const score = route === 'feature' ? 0.65 : 0.1
  const keys = ['iae','csu','ve','r','ua']
  return { project: 'brownfield', rationale: '已核对查询范围、调用方和回归命令。', authorization,
    scores: Object.fromEntries(keys.map(key => [key, score])),
    evidence: Object.fromEntries(keys.map(key => [key, '已核对订单接口和测试 ' + key])) }
}
