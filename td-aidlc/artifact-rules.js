import { engineeringRule } from './engineering.js'

const sections = {
  'reverse-engineering.md': ['分析范围', '变更影响', '验证依据'],
  'business-overview.md': ['业务背景', '主要业务流程'],
  'architecture.md': ['架构概览', '模块职责', '交互时序'],
  'code-structure.md': ['目录与模块', '实现惯例'],
  'api-documentation.md': ['接口清单', '调用约定'],
  'component-inventory.md': ['组件清单', '依赖与职责'],
  'technology-stack.md': ['技术栈及版本', '运行和构建工具'],
  'dependencies.md': ['内部依赖', '外部依赖'],
  'code-quality-assessment.md': ['现有验证', '风险和技术债'],
  'reverse-engineering-timestamp.md': ['扫描记录', '覆盖范围'],
  'team-practices.md': ['协作方式', '最小端到端验证', '测试实践', '部署方式', '代码风格'],
  'discovered-rules.md': ['必须遵守', '禁止事项'],
  'evidence.md': ['来源与证据', '推断与待确认'],
  'practices-discovery-timestamp.md': ['检查时间与提交'],
  'requirements-analysis-questions.md': ['需求分析', '澄清记录', '完整性检查'],
  'requirements.md': ['意图分析', '功能需求', '非功能需求', '约束', '假设', '范围之外', '待解决问题'],
  'mockups.md': ['页面与状态', '交互说明'],
  'interaction-spec.md': ['交互决策', '状态流转'],
  'design-system-mapping.md': ['组件映射'],
  'accessibility-checklist.md': ['无障碍检查'],
  'components.md': ['组件清单', '组件关系', '数据归属', '外部依赖', '设计依据'],
  'decisions.md': ['架构决策'],
  'unit-of-work.md': ['工作单元', '职责与边界', '实现约束'],
  'unit-of-work-dependency.md': ['依赖数据', '集成点与并行机会'],
  'unit-of-work-story-map.md': ['需求映射', '覆盖检查'],
  'contract-summary.md': ['接口概览', '契约定义', '兼容与失败行为'],
  'entities.md': ['实体模型', '关系概览'],
  'rules.md': ['业务规则', '规则摘要'],
  'functional-spec.md': ['功能规格', '执行流程', '状态流转', '追溯关系'],
  'frontend-components.md': ['组件结构', '状态与交互', '接口与校验'],
  'performance-requirements.md': ['性能目标', '验收方法'],
  'security-requirements.md': ['威胁与约束', '安全需求与验收'],
  'scalability-requirements.md': ['容量与扩展目标', '验收方法'],
  'reliability-requirements.md': ['可用性与恢复目标', '验收方法'],
  'observability-requirements.md': ['信号与告警目标', '验收方法'],
  'tech-stack-decisions.md': ['技术选型', '选型理由'],
  'performance-design.md': ['性能方案', '指标与验证'],
  'security-design.md': ['安全方案', '风险与验证'],
  'scalability-design.md': ['扩展方案', '触发与验证'],
  'reliability-design.md': ['韧性与恢复', '故障验证'],
  'observability-design.md': ['日志指标与追踪', '告警设计'],
  'logical-components.md': ['逻辑组件', '边界与故障域'],
  'infrastructure-specification.md': ['部署拓扑与环境', '资源清单', '安全与变更'],
  'monitoring-design.md': ['监控信号', '告警与响应'],
  'cicd-pipeline.md': ['现有流水线', '验证与回滚'],
  'code-generation-plan.md': ['变更范围', '实施步骤', '测试约定', '验收与追溯', '假设'],
  'unit-test-instructions.md': ['测试范围', '环境与数据', '执行命令'],
  'code-summary.md': ['改动文件', '需求与测试覆盖', '偏差和剩余风险'],
  'build-instructions.md': ['依赖与环境', '构建命令', '常见故障'],
  'build-and-test-summary.md': ['构建与测试结论', '目标验证矩阵', '剩余风险'],
  'test-results.md': ['实际执行', '结果与证据', '失败与未验证'],
  'cross-unit-traceability.md': ['需求与用例覆盖', '缺口与结论'],
  'integration-test-instructions.md': ['集成边界与数据', '外部依赖与替身', '执行命令', '真实系统补验'],
  'performance-test-instructions.md': ['性能目标', '场景与基线', '执行命令'],
  'security-test-instructions.md': ['安全目标', '测试范围', '执行命令'],
  'contract-test-instructions.md': ['契约范围', '执行命令'],
  'e2e-test-instructions.md': ['环境与旅程', '执行命令'],
  'accessibility-test-instructions.md': ['无障碍目标', '执行命令'],
}

const guidance = {
  'reverse-engineering.md': '只调查当前任务。分析范围写仓库、路径和代码版本。按需增列现有业务行为、核心调用链、现有契约。变更影响写涉及的上下游和风险。验证依据给出源码位置、测试及未查证事项，区分事实和推断。不重复词表和 ADR。',
  'requirements.md': '用标题或表格明确列出 FR1、FR1.1、NFR1 等编号。每项功能需求写明适用的角色、目标、使用场景、正常行为和异常分支。验收条件直接写在对应的 FR 下，明确前置条件、操作和可观察结果。非功能需求写可验证目标。阐明假设及其理由，不能确定的事项单独标记。至少定义一项功能需求。',
  'requirements-analysis-questions.md': '需求分析写范围、事实出处和分支。澄清记录中每题用「### Q1 问题」及唯一编号，逐行记录轮次、依赖（无或题号列表）、建议及理由。依赖题按 next 的 interview.basis 记录前置指纹，保留真人原答，关联 FR、NFR 和项目文档。未决题标注「状态：待确认」，解决后改为「状态：已确认」。失效题改为「状态：已失效」并写「失效依据：具体原因」，删除空答案。完整性检查写核对依据，最后独立一行「未决事项：无」。',
  'architecture.md': '写出组件/系统职责和调用方式。交互时序用 Mermaid 或文本呈现，区分证据和推断。',
  'interaction-spec.md': '按功能需求组织交互规则。使用 UX1.1.1 标识界面决策并引用对应的 FR，记录信息来源、操作结果和异常状态。',
  'components.md': '给出 fenced yaml 或 json 的对象，键 components 是数组，每项含 id、responsibilities、depends_on、external_dependencies、entities 字段。随后附组件图、数据归属和关键理由。YAML 块可以使用 JSON 语法。',
  'decisions.md': '对涉及真实取舍且难以反转的决定记录背景、备选方案、选择理由、后果及涉及的需求编号。引用适用的已有决定。',
  'unit-of-work.md': '每个单元写明承接的 FR、所交付的行为、可观察的完成条件和验证方式。标明最早能打通的端到端单元。支撑单元写明其交付物及所支持的 FR。',
  'unit-of-work-dependency.md': '在 fenced yaml 或 json 中写工作单元依赖图。对象键 units 为数组，每项包含 id、depends_on 数组、requirements（承接的 FR/NFR 编号数组）、domains（已登记领域标识数组，无则 []）和可选 kind。kind 可用 service、spec、ui、packaging、library。只把必须先完成的单元列入 depends_on，在正文说明相应的阻塞条件。顺序必须无环。',
  'unit-of-work-story-map.md': '将上游 FR 映射到工作单元和相应完成条件，允许列适用的 NFR。每个工作单元要有覆盖项。',
  'contract-summary.md': '按跨单元边界或对外使用者列接口，写请求、响应、版本、错误、鉴权和幂等约定。协议适用时内联 OpenAPI、AsyncAPI 或共享 schema。',
  'entities.md': '用 fenced yaml 或 json 的 entities 数组记录实体，每项含 id、attributes 数组、relationships 数组。属性写类型、约束、引用和默认值。',
  'rules.md': '用 fenced yaml 或 json 的 rules 数组记录规则。每项含稳定编号 BR1.1、适用条件、判断逻辑、失败行为及来源需求。字段 id、condition、logic、onViolation、source。',
  'functional-spec.md': '一个单元的业务行为以本文件为准。列用例顺序、状态转移、外部交互、异常与验收，并引用实体、规则和对应的 FR。',
  'code-generation-plan.md': '写最小可实施步骤及顺序、受影响路径、各项需求对应的实现和验证方法。适用时把工作单元与其完成条件、验证目标及主要模块关联。缺陷修复计划记录最小复现输入、触发条件、预期与实际结果和拟执行的回归命令。测试约定说明需跑的单元、集成和端到端层级、环境、依赖及覆盖要求。设计有实质性变化时重新审批编码计划。',
  'code-summary.md': '按实际改动记录文件、需求和测试覆盖。适用时引用复现及修复后的验证调用，说明判定症状一致的依据、排除的假设和剩余证据缺口。',
  'unit-execution-plan.json': '多单元任务随编码计划提供调度依据。格式为 {"units":[{"id":"U1","assignment":"本单元职责","paths":["新服务目录"],"reads":["旧服务/模块"]}]}。paths 为写入范围，reads 为关联读取范围，使用工作区相对路径。无法确定范围时 paths 留空并在 assignment 说明，单独派发。',
  'integration-test-instructions.md': '明确哪些检查用模拟系统、哪些要求真实下游，写准备环境、命令、测试数据和证据。真实联调只能在有实际运行证据时写通过。',
  'build-and-test-summary.md': '目标验证矩阵逐条写来源、预期、实际、证据及通过、不满足、未验证结论。说明没测试到的需求及阻塞原因。',
  'test-results.md': '记录实际执行的命令、环境、结果和证据。失败记录异常栈、预期与实际结果、验证调用及对应症状。适用时对照修复前后的检查或性能基线。没有证据的适用测试写未验证，明确影响与补验方案。',
  'cross-unit-traceability.md': '汇总跨单元的 FR、NFR、UX 到代码和测试的证据，标出缺口，以及是否能进入发布准备。',
  'traceability.json': '使用 coverage 数组，逐项覆盖 status 返回的 expectedTraceability，每个编号只写一条。OK 优先用本次提交的完整文件名，例如 {"id":"FR1","status":"OK","target":"decisions.md"}。正文编号仅支持 FR1、FR1.1、NFR1、NFR1.1、UX1.1.1、BR1.1、U1 对应的格式，且编号必须出现在本次产物中。自定义组件或决策编号请用其所在文件名。多个有效目标可用空白、逗号或顿号分隔。N/A 的 target 填不适用原因。Deferred 的 target 填当前路线中负责验证的后续阶段编号。',
}

const optionalArtifacts = {
  '1.2': ['practices-discovery-timestamp.md'],
  '1.4': ['mockups-preview.html'],
  '2.1': ['frontend-components.md'],
  '2.5': ['unit-execution-plan.json'],
  '2.7': ['integration-test-instructions.md', 'performance-test-instructions.md', 'security-test-instructions.md',
    'contract-test-instructions.md', 'e2e-test-instructions.md', 'accessibility-test-instructions.md'],
}

const structured = {
  'components.md': ['components', ['id', 'responsibilities', 'depends_on', 'external_dependencies', 'entities']],
  'entities.md': ['entities', ['id', 'attributes', 'relationships']],
  'rules.md': ['rules', ['id', 'condition', 'logic', 'onViolation', 'source']],
  'unit-of-work-dependency.md': ['units', ['id', 'depends_on', 'requirements', 'domains']],
}

export const requirementKinds = { FR: 'functional', NFR: 'non-functional' }
export const answerTag = '[Answer]:'

export function submissionFiles(stage, route) {
  if (stage.id === '3.1') return []
  const optional = (optionalArtifacts[stage.id] ?? [])
    .filter(name => name !== 'unit-execution-plan.json' || route === 'feature')
  return [...stage.files.map(name => ({ name, required: true })), ...optional.map(name => ({ name, required: false }))]
}

export function writingFor(stage, route, engineeringVersion) {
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
    const rule = engineeringVersion === 1 && engineeringRule(name)
    if (rule) note += rule.note
    return { ...file, headings: sections[name] ?? [], note, ...(rule?.labels && { labels: rule.labels }),
      ...(rule && name === 'unit-of-work-dependency.md' && { slices: true }) }
  })
}

export const structuredArtifacts = structured
export const documentHeadings = sections
