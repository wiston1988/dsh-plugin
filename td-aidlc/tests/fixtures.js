import { documentHeadings, structuredArtifacts } from '../artifact-rules.js'

const structuredContent = {
  'components.md': { components: [{ id: 'orders', responsibilities: ['查询订单'], depends_on: [], external_dependencies: [], entities: [] }] },
  'entities.md': { entities: [{ id: 'order', attributes: [], relationships: [] }] },
  'rules.md': { rules: [{ id: 'BR1.1', condition: '订单存在', logic: '返回订单', onViolation: '拒绝', source: 'FR1' }] },
  'unit-of-work-dependency.md': { units: [{ id: 'U1', depends_on: [], kind: 'service', requirements: ['FR1'], domains: [] }] },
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
    return { name, content: ['# 阶段产物', headings + shape].join('\n\n') }
  })
}

export function fixtureImplementation(task) {
  const units = task.units ?? []
  const scopes = units.filter(unit => !unit.completion).map(unit => ({ id: unit.id, paths: [] }))
  return { scope: '订单服务及相关测试', paths: [], unitPaths: scopes, checks: [
    { id: 'regression', target: 'FR1 回归验证', command: 'npm test' },
    ...units.map(unit => ({ id: unit.id, unitId: unit.id, target: `${unit.id} 验证`, command: `npm test -- ${unit.id}` })),
  ] }
}

export const mapPath = 'aidlc/memory/GLOSSARY-MAP.md'
export const orderGlossary = 'aidlc/memory/domains/ordering/GLOSSARY.md'
export function domainMap(...ids) {
  const domains = ids.map(id => ({ id, name: ({ ordering: '订单', refund: '退款', login: '登录', marketing: '营销' })[id] ?? id, description: '管理对应业务' }))
  return ['# 领域地图', '```json', JSON.stringify({ domains }), '```'].join('\n')
}
