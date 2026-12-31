# 按用户请求重评剩余工作，独立处理变更和恢复

采用 [AWS 的执行中重新编排方式](https://github.com/awslabs/aidlc-workflows/blob/a10452c2de680f87996b71d633bafb6629280dfd/docs/guide/05-scopes-and-depth.md#the-adaptive-composer)，取代 ADR-0034 的关键事件自动触发五维重评规则。用户通过命令或自然语言要求重新判断剩余计划时，才调用 Composer。正常完成阶段、到达固定节点、发现新证据或测试失败均不自动触发五维重评。

## 重新判断剩余计划

按 [AWS 的重评步骤](https://github.com/awslabs/aidlc-workflows/blob/a10452c2de680f87996b71d633bafb6629280dfd/core/agents/aidlc-composer-agent.md#L544-L574)，读取已完成工作的实际产物、审批、退回和修订记录，逐项重估五维风险，不按阶段固定降分。以已生效的计划为基准，只建议改变必要性发生变化的后续阶段，逐项说明证据和影响。保留原预设和执行深度，不重新匹配预设。

引擎严格校验变更后的依赖，禁止新增必要输入缺口。无实际调整时说明原因，直接继续。有调整建议时经用户批准后才应用并记录。用户本人明确点名增删阶段时，直接校验并执行可行的调整，说明如何撤销，无须再次确认同一指令。阶段调整不能扩大实施授权或免除强制要求。

## 变更与恢复

已完成、正在执行和已越过的阶段不由 Composer 改写。ADR-0035 的定向补做改为独立恢复操作。遵循 [AWS 变更恢复协议](https://github.com/awslabs/aidlc-workflows/blob/a10452c2de680f87996b71d633bafb6629280dfd/core/aidlc-common/protocols/stage-protocol-recovery.md#L258-L298)，局部修订留在当前阶段，影响上游工作时说明影响，归档受影响产物并按需回退。验证失败沿用诊断和修复流程。

范围、验收条件及证据变化按 ADR-0040、ADR-0043 和 ADR-0044 处理。用户撤回的授权立即失效。必要证据失效时暂停依赖该证据的工作，复核或补齐后再继续，无须等待用户提出五维重评。
