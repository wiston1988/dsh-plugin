# 主代理与十四个专业角色分工

为使各阶段复用同一套角色职责和专业知识，专业角色与 [AWS 的十四个角色](https://github.com/awslabs/aidlc-workflows/tree/7ca69ce91bd7c92ec5d8ab5c22c7803b3c6bee55/core/agents) 对齐。新增合规专家，取消本地专设的代码评审和需求查证角色。主代理（Conductor）另行定义，贯穿整个工作流，按统一执行协议组织各阶段工作。编排角色（Composer）负责评估风险和拟定工作流方案，计入十四个专业角色。

## 主代理执行协议与审批

主代理按 [AWS 主代理执行规范](https://github.com/awslabs/aidlc-workflows/blob/7ca69ce91bd7c92ec5d8ab5c22c7803b3c6bee55/core/aidlc-common/conductor.md) 组织阶段开始与完成汇报、提问澄清、协作与评审，并区分保留现有成果、局部修改和重新开展。阶段完成时说明产物、评审结论和未决风险。仅需汇报的阶段不额外等待用户确认，避免低风险任务反复中断。

工作流启动仍按本地授权规则处理。阶段审批沿用 [ADR-0029](0029-risk-based-stage-approval.md)，在需求确认、编码计划确认和测试结果验收三个确认点按综合风险、单项高风险和实际证据决定能否自动通过。专业评审与人工审批分别判断，关闭评审不免除适用的人工确认或验证要求。主代理不能用阶段汇报代替用户决定。

## 阶段分工

在现有十五个阶段的元数据中分别声明执行模式、阶段负责人、辅助角色和独立评审者。评审配置包含评审对象、评审类型和最大轮次。阶段指引、实际派发和[知识专题选择](0055-stage-role-knowledge.md)共用这份分工，避免角色列表与实际评审分派不一致。引擎结合路线和任务状态核对最终生效的分工。

## 专业能力与技术栈

各角色对齐 AWS 对应角色的职责和专业知识深度，技术选型依据项目已有的代码、配置、部署清单和团队约定。平台专家保留架构、容量规划、安全、可靠性和成本评估方法，结合实际环境核对 SCM 配置、机房差异、部署平台及回滚条件。仅在项目确实采用相应服务时引入云厂商专属指导，证据不足时明确列出待核实项。发布仍由公司人员在外部平台执行。

## 需求查证与编码评审

[需求分析](https://github.com/awslabs/aidlc-workflows/blob/7ca69ce91bd7c92ec5d8ab5c22c7803b3c6bee55/core/aidlc-common/stages/inception/requirements-analysis.md)由主代理以产品角色在主对话中完成，直接查证事实、澄清取舍，不另派需求查证子代理。启用需求评审时，由产品负责人独立评审。

[代码生成](https://github.com/awslabs/aidlc-workflows/blob/7ca69ce91bd7c92ec5d8ab5c22c7803b3c6bee55/core/aidlc-common/stages/construction/code-generation.md)由开发角色实施。启用评审时，架构评审者在实施完成后独立核对计划、实际源码变更和测试证据。分单元实施时，按[单元评审协议](https://github.com/awslabs/aidlc-workflows/blob/7ca69ce91bd7c92ec5d8ab5c22c7803b3c6bee55/core/aidlc-common/protocols/stage-protocol-reviewer-unit.md)限定评审范围。常规快速路线关闭评审，缺陷修复路线的评审最多提供建议。

本决定取代 [ADR-0023](0023-unit-and-integration-review.md) 中多单元合入后固定追加独立集成代码评审的要求。跨单元行为由构建与测试阶段通过集成验证和需求追溯核对。

## 本地评审边界

上游[建议型评审](https://github.com/awslabs/aidlc-workflows/blob/7ca69ce91bd7c92ec5d8ab5c22c7803b3c6bee55/core/aidlc-common/protocols/stage-protocol-reviewer.md)把判断交给人工确认。本地风险审批可能自动通过，因此在允许阻断的路线中，需求分析和工作单元拆分仍保留有证据的阻断能力，避免已确认的业务冲突直接进入实施。细化原型、领域设计和契约设计采用单轮建议。编码计划、构建与测试、发布计划仍有本地的专业评审。

阻断型评审以阶段元数据中的最大轮次为限。达到上限仍有问题时停止自动退修，保留未解决项，按回执等待决定。预检失败和评审服务调用失败不计为已完成的评审轮次。用户明确继续后仍需重新核验。
