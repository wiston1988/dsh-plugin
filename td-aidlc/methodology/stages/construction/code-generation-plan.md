---
{
  "id": "2.5",
  "name": "编码计划",
  "gate": "编码计划确认",
  "mode": "inline",
  "lead": "developer",
  "support": [],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "code-generation-plan.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "code-generation-questions.md",
      "unit-test-instructions.md"
    ]
  },
  "knowledge": {
    "developer": {
      "minimal": [
        "implementation"
      ],
      "standard": [
        "tests"
      ],
      "comprehensive": [
        "concurrency"
      ]
    },
    "architecture-reviewer": {
      "minimal": [
        "contract"
      ],
      "standard": [
        "design"
      ],
      "comprehensive": [
        "failure"
      ]
    }
  },
  "questions": [
    "改动哪些业务文件，是否包含配置、迁移或外部契约？",
    "要实际执行哪些构建和验证命令？"
  ],
  "outputs": [
    "实施范围",
    "验证计划"
  ],
  "core": true,
  "artifacts": [
    {
      "name": "code-generation-plan.md",
      "headings": [
        "变更范围",
        "实施步骤",
        "测试约定",
        "验收与追溯",
        "假设"
      ],
      "labels": [
        "入口与验收映射",
        "测试边界与缺口"
      ],
      "note": "写最小可实施步骤及顺序、受影响路径、各项需求对应的实现和验证方法。适用时把工作单元与其完成条件、验证目标及主要模块关联。缺陷修复计划记录最小复现输入、触发条件、预期与实际结果和拟执行的回归命令。测试约定说明需跑的单元、集成和端到端层级、环境、依赖及覆盖要求。设计有实质性变化时重新审批编码计划。"
    },
    {
      "name": "code-generation-questions.md"
    },
    {
      "name": "unit-test-instructions.md",
      "headings": [
        "测试范围",
        "环境与数据",
        "执行命令"
      ]
    },
    {
      "name": "unit-execution-plan.json",
      "optional": true,
      "note": "多单元任务随编码计划提供调度依据。格式为 {\"units\":[{\"id\":\"U1\",\"assignment\":\"本单元职责\",\"paths\":[\"新服务目录\"],\"reads\":[\"旧服务/模块\"]}]}。paths 为写入范围，reads 为关联读取范围，使用工作区相对路径。无法确定范围时 paths 留空并在 assignment 说明，单独派发。"
    }
  ],
  "protocols": [
    "evidence",
    "plan",
    "acceptance",
    "units"
  ],
  "lightweight": {
    "name": "准备变更",
    "rule": "说明范围、方案和验证目标。缺陷修复登记复现方式。",
    "protocol": "prepare"
  }
}
---

# 2.5 编码计划

## 阶段要求

写明实施范围、实施步骤、验收映射和拟执行的测试。功能开发按工作单元依赖排序，确认实施范围和验证目标后再写应用代码。

## 适用条件

各路线均在写业务代码前执行。

## 执行方法

checks[].acceptance 逐项引用单元验收原文，未拆单引用需求可观察结果。另列全局可执行检查 kind=typecheck 和 kind=suite，不适用则分别在 implementation.typecheckGap 和 suiteGap 说明依据。 用户、团队实践或本次计划选用 TDD 时设置 implementation.tdd=true。新增或变更行为用 kind=behavior，保留原行为用 regression，样式和标志用 resource 检查实际呈现或资源。后两类须有验收命令，允许首次通过。构建用独立的 kind=build，不挂单元和验收。仅 behavior 逐项填写只有一个行为的 acceptance 数组、seam（已确认入口原文）、testPath（测试文件）、expected（独立预期依据）、redSignal（失败断言实际输出的单一标记，不加解释性前缀）、mockSource（契约来源或真实依赖）及唯一的单例定向命令。测试文件须在本单元写入范围内。 将批准的测试入口和每条验收条件对应到具体检查、同类测试或补验安排，说明替身、环境和缺口。随计划列出编号、交付、验收和真正的前置，确认粒度、阻塞及合并拆分意见。如需调整依赖或拆分，按 revisionFeedback 用 tools.rewind_units 回到 1.6 修订再确认。 把适用 ADR 的关键约束写入单元职责和验证目标。用 implementation.scope 概述交付目标与涉及的项目、目录或模块。按依赖从最小可运行单元开始，每个单元至少绑定一条可执行验证命令。新项目可直接填写将创建的执行目录。 多单元用 unit-execution-plan.json 给出每个单元的 assignment、项目或目录写入范围 paths、跨单元读取范围 reads，避免遗漏。共享读写依赖不明时单独派发。 缺陷修复记录能触发实际症状的最小输入、前置条件、预期与实际结果，用 implementation.reproductionCheckId 指定最窄的复现或回归检查，省略时取首个可执行检查。性能回归写明基线、负载和比较指标。缺少环境或数据时，记录已有证据、复现尝试与缺口。 测试约定写明执行顺序、覆盖和前置条件。定向回退后以状态中的诊断、前次产物和受影响单元为输入，按原计划修复。

## 评审

逐个对照批准的测试入口、单元验收项、命令及人工补验。区分新增或变更行为、已有行为回归和资源验证，禁止用构建成功代替验收。检查 TDD 的定向命令、断言标记、独立预期和替身依据，核对类型检查与全量回归缺口。检查拆分粒度和依赖，明确指出遗漏的行为或不可执行的命令。

## 缺陷诊断

疑难、偶发或性能缺陷在 implementation.diagnosis 填 kind（functional、intermittent 或 performance）和 originalCheckId。用 reproductionCheckId 指向最小回归，若同一检查已足够可共用编号。性能另填 workload 和含单位的 metric。优先选择能断言用户具体症状的快速测试，也可使用请求回放、固定输入脚本、浏览器或新旧版本对比。偶发问题固定随机种子，重复触发并统计次数。性能检查用同一负载和阈值判定失败。缺复现条件时列明尝试，索取脱敏样本或环境，禁止凭猜测修复。

## 分步手册

1. 按单元读入已批准需求、设计、契约、实践和仓库现状。核对用户已有改动、禁止修改范围和实际构建入口。

2. 将每项可观察结果映射到公开入口、拟改文件和检查。区分行为变更、保持行为的重构、资源调整和纯构建工作。

3. 列出先后依赖、共享文件和隔离策略。用并行写入与迁移回滚反查计划，发现拆分不合理时回到单元划分。

4. 为行为用例写出独立预期、失败信号、测试边界、替身来源和可重复命令。区分缺陷复现、保留行为基线与新增行为的红绿循环。

5. 确认类型检查、全量回归、环境前置和不可执行项的具体缺口。逐条检查命令所在目录及参数，不能以空测试集作为成功。

6. 交付计划、测试说明和适用的单元执行数据。以宿主确认的路径、命令和修订为实施边界，计划变化先修订并重新核验授权。
