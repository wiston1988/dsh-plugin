---
{
  "id": "1.6",
  "name": "生成工作单元",
  "mode": "inline",
  "lead": "architect",
  "support": [
    "delivery"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "unit-of-work.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "unit-of-work-dependency.md",
      "unit-of-work-story-map.md",
      "units-generation-questions.md",
      "traceability.json"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "boundary"
      ],
      "standard": [
        "dependency"
      ],
      "comprehensive": [
        "migration"
      ]
    },
    "delivery": {
      "minimal": [
        "slicing"
      ],
      "standard": [
        "dependencies"
      ],
      "comprehensive": [
        "coordination"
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
    "哪个单元能最早打通可验证的端到端行为？",
    "哪个前置单元必须完成，后续单元才能开始？"
  ],
  "outputs": [
    "单元与依赖"
  ],
  "inputs": [
    "需求边界",
    "验收条件"
  ],
  "firstUse": [
    "1.7",
    "2.1",
    "2.5"
  ],
  "core": false,
  "artifacts": [
    {
      "name": "unit-of-work.md",
      "headings": [
        "工作单元",
        "职责与边界",
        "实现约束"
      ],
      "note": "每个单元写明承接的 FR、所交付的行为、可观察的完成条件和验证方式。标明最早能打通的端到端单元。支撑单元写明其交付物及所支持的 FR。"
    },
    {
      "name": "unit-of-work-dependency.md",
      "headings": [
        "依赖数据",
        "集成点与并行机会"
      ],
      "structure": [
        "units",
        [
          "id",
          "depends_on",
          "requirements",
          "domains"
        ]
      ],
      "note": "在 fenced yaml 或 json 中写工作单元依赖图。对象键 units 为数组，每项包含 id、depends_on 数组、requirements（承接的 FR/NFR 编号数组）、domains（已登记领域标识数组，无则 []）和可选 kind。kind 可用 service、spec、ui、packaging、library。只把必须先完成的单元列入 depends_on，在正文说明相应的阻塞条件。顺序必须无环。"
    },
    {
      "name": "unit-of-work-story-map.md",
      "headings": [
        "需求映射",
        "覆盖检查"
      ],
      "note": "将上游 FR 映射到工作单元和相应完成条件，允许列适用的 NFR。每个工作单元要有覆盖项。"
    },
    {
      "name": "units-generation-questions.md"
    },
    {
      "name": "traceability.json"
    }
  ],
  "protocols": [
    "units",
    "acceptance"
  ],
  "summaryConfirmation": true
}
---

# 1.6 生成工作单元

## 阶段要求

拆出可实现、可验证的工作单元，写出无环依赖图和需求到工作单元的映射。即使只有一个工作单元也要记录。

## 适用条件

功能开发路线需要工作单元，即使只有一个。

## 执行方法

在依赖图每个单元的 requirements 列承接的需求编号，domains 列所属领域标识，无则 []。遵循既有领域边界和依赖约束，优先按可独立演示或验证的端到端行为拆分，选一个最小可运行单元先打通相关层。每个单元写明承接的 FR、可观察的完成条件、边界、职责、部署方式、实现复杂度、种类和涉及仓库。支撑单元说明交付物、验证方式及其支持的 FR。 按原文把每个已确认的可观察结果分配到至少一个单元的 acceptance 数组。先处理 revisionFeedback 中的拆分意见。每个行为单元须能在一个独立上下文完成，贯穿所需数据、接口、界面和测试，禁止按技术层机械拆分。先识别并安排必要的行为保持型前置重构。逐项列交付、验收、阻塞理由和范围依据。独立检查是否应合并或继续拆小。按影响范围划分迁移批次，每批保持兼容并验证。无法独立通过时将耦合改动合为一个可验证单元，说明集成验证和剩余风险。 在现有依赖图中只列确实阻塞实施的前置单元。核对每个上游 FR 都有单元承接，按依赖排序。大范围兼容迁移可依次拆成引入兼容形式、分批迁移、清理旧形式，并为各步写明兼容或回归检查。

## 评审

检查每个行为单元能否在一次独立上下文完成并单独演示或验证。把建表、接口、界面按层分票却不能独立交付，伪装成支撑工作，验收空泛或虚假阻塞，有具体证据时用 blocking。核实前置重构和兼容迁移顺序。
