---
{
  "id": "2.6",
  "name": "代码生成",
  "mode": "subagent",
  "lead": "developer",
  "support": [],
  "reviewer": {
    "role": "code-reviewer",
    "artifact": "code-summary.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "traceability.json"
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
    "code-reviewer": {
      "minimal": [
        "source"
      ],
      "standard": [
        "evidence"
      ],
      "comprehensive": [
        "failure"
      ]
    }
  },
  "questions": [
    "计划、接口契约或测试边界是否变化到需要重审？"
  ],
  "outputs": [
    "实施结果"
  ],
  "inputs": [
    "实施范围",
    "验证计划"
  ],
  "core": true,
  "artifacts": [
    {
      "name": "code-summary.md",
      "headings": [
        "改动文件",
        "需求与测试覆盖",
        "偏差和剩余风险"
      ],
      "note": "按实际改动记录文件、需求和测试覆盖。适用时引用复现及修复后的验证调用，说明判定症状一致的依据、排除的假设和剩余证据缺口。"
    },
    {
      "name": "traceability.json"
    }
  ],
  "protocols": [
    "coding"
  ],
  "lightweight": {
    "name": "实施与自检",
    "rule": "按登记范围完成改动和测试，检查实际差异。",
    "protocol": "implement"
  }
}
---

# 2.6 代码生成

## 阶段要求

读取已确认的编码计划，按依赖实现。补充适用的用例和回归测试，记录改动。需要实质性改变需求或编码计划时先请求回退。

## 适用条件

编码计划已被用户确认。

## 执行方法

{{behaviorTests}} 由宿主逐项派发和运行。新增或改变行为按 TDD 执行，先核实指定失败断言，再最小实现并重跑同一检查及类型检查。已有行为和资源分别核对回归与呈现。失败时按 codingFailure.read 读取输出，按诊断修复或回退修订计划，不以接管或跳过代替证据。 核对单元回执中的术语和决策依据，沿用确认过的计划和项目规范，按适用测试约定实施。缺陷修复有可执行检查时，首次派发前按 preferredCall 运行复现检查。核对失败与报告的症状是否一致，通过时记录未复现，环境阻塞按 nextActions 处理。系统诊断按 diagnosis 指引逐步记录证据，未证实根因前停止修复。 修复后重跑同一获批检查，记录修复前后调用和症状差异。记录无法复现的依据及待补验证，移除本次临时诊断代码。 开发子代理按宿主权限使用 Bash 和文件工具创建项目、复制迁移、准备依赖和构建。必要的关联改动记录原因，插件自动生成实际变更清单。原计划内的失败修复复用审批。 按 preferredCall 依次执行检查、派发、合入和验证。跳过单元不会解锁依赖它的单元。仅在用户授权接管后调用 complete_unit。启用评审时由代码评审者逐单元核查实际源码，跨单元行为交给构建与测试验证。记录文件与计划映射、偏差和证据。已确认需求发生实质变更时发起回退。

## 评审

{{behaviorTests}}按单元验收项核实实现、测试和未覆盖行为，检查接口是否暴露内部细节。核实新增或改变的行为先红后绿，保留行为和资源有直接验证证据，首次通过转回归须有原实现和覆盖依据，检查是否删除、跳过或放松了之前的断言，证据与实际用例不符时阻断。

## 缺陷诊断

先重放原场景，再逐项缩减输入、步骤或配置，每次只减一项并复跑。用 read_verification_output 核对两项失败都对应报告的症状，输出和样本先脱敏。按 record_diagnosis 模板填实际证据，确认匹配才设 symptomMatched。先向用户展示按可能性排序的 3 至 5 个假设及各自可证伪的预测，无需额外审批。随后每次只改变一个变量，优先只读调试、对照或性能剖析。按原顺序填探查、结果及 confirmed、excluded 或 inconclusive。证据不足继续查证，全部排除就重列假设。源码变动后重新复现，临时日志统一使用 diagnosis.probeTag。
