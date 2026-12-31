---
{
  "id": "1.2",
  "name": "团队实践发现",
  "mode": "subagent",
  "lead": "pipeline-deploy",
  "support": [
    "quality",
    "developer",
    "devsecops"
  ],
  "knowledge": {
    "pipeline-deploy": {
      "minimal": [
        "discovery"
      ],
      "standard": [
        "pipeline"
      ],
      "comprehensive": [
        "provenance"
      ]
    },
    "quality": {
      "minimal": [
        "strategy"
      ],
      "standard": [
        "regression"
      ],
      "comprehensive": [
        "reliability"
      ]
    },
    "developer": {
      "minimal": [
        "scan"
      ],
      "standard": [
        "structural-map"
      ],
      "comprehensive": [
        "drift"
      ]
    },
    "devsecops": {
      "minimal": [
        "trust"
      ],
      "standard": [
        "threats"
      ],
      "comprehensive": [
        "pipeline"
      ]
    }
  },
  "questions": [
    "集成分支是什么，变更通过 PR 还是其他入口合并？",
    "先写还是后写测试，本次要求哪些层级和覆盖？",
    "是否需要最小可运行端到端验证，发布由哪个平台负责？"
  ],
  "outputs": [
    "团队实践"
  ],
  "firstUse": [
    "2.7"
  ],
  "core": false,
  "prior": [
    20,
    "ve"
  ],
  "artifacts": [
    {
      "name": "team-practices.md",
      "headings": [
        "协作方式",
        "最小端到端验证",
        "测试实践",
        "部署方式",
        "代码风格"
      ]
    },
    {
      "name": "discovered-rules.md",
      "headings": [
        "必须遵守",
        "禁止事项"
      ]
    },
    {
      "name": "evidence.md",
      "headings": [
        "来源与证据",
        "推断与待确认"
      ]
    },
    {
      "name": "practices-discovery-questions.md"
    },
    {
      "name": "practices-discovery-timestamp.md",
      "optional": true,
      "headings": [
        "检查时间与提交"
      ]
    }
  ],
  "summaryConfirmation": true
}
---

# 1.2 团队实践发现

## 阶段要求

先找仓库规范及实际的构建、测试和发布做法，只问尚未确定的实践。

## 适用条件

功能开发路线明确团队实践时。

## 执行方法

开启摘要确认时首次 discover_practices 只收集问题和事实。核对问题文件并确认后，再次调用生成实践产物。已有问题文件时先复用并核实，禁止覆盖真人原答。从项目规则、仓库设置、已有流水线和测试命令提炼团队实践。区分组织默认值、项目现状、历史 ADR 约束和本次决定。测试实践明确 TDD、BDD、验收驱动或实现后测试，并写出执行次序和证据。
