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

## 分步手册

1. 核实团队规则是否仍适用。对照根目录和子模块规范、分支保护、构建脚本及最近成功流水线，标出冲突和不可访问项。

2. 流水线负责人先起草实践候选。每条记录适用目录、实际命令、触发条件、责任方与失败影响，区分强制检查、惯例和个人偏好。

3. 若宿主启用协作者，质量、开发、安全分别从原始材料独立查证测试顺序、提交约束和安全检查。保留不同结论的来源，避免用草稿暗示答案。

4. 只就未决差异访谈。例如本地允许跳过集成测试时，核实合并前在哪里强制执行以及失败时谁处理。

5. 核对问题文件、真人修订和确认状态。要求确认时首轮仅收集事实和问题，获准后再由宿主生成正式成果。

6. 合并同义规则，按模块保留例外。对照执行记录复核发现，未经批准的候选不提升为团队规范。交接测试约定、审批边界和刷新条件。

### 处理规则冲突与两轮交付

先从适用的项目指令、构建脚本、合并检查和最近可见的执行记录抽取候选。按目录区分默认分支与实际集成分支、提交时检查与合并后检查、开发环境习惯与强制流水线。历史成功一次不足以证明强制执行。

例如仓库指南要求集成测试，流水线却只在带标签的变更上运行。先查触发过滤、继承模板和分支保护。仍不明确时只问“无标签变更合入前由哪里完成集成验证”。把原答、路径和例外一起保存。

要求摘要确认时，首次发现只核实问题和证据，保留已填答案。确认后重新取得执行入口，再由负责人汇总。team-practices.md 说明团队怎样工作，discovered-rules.md 只列有依据的强制约束，evidence.md 逐项指出来源和局限。交接测试先后、最低验证层级、是否需要最小端到端路径及无法运行时的处置。
