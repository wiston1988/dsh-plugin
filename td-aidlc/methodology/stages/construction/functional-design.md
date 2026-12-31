---
{
  "id": "2.1",
  "name": "功能设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "developer"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "entities.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "rules.md",
      "functional-spec.md",
      "functional-design-questions.md",
      "traceability.json"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "boundary"
      ],
      "standard": [
        "domain"
      ],
      "comprehensive": [
        "consistency"
      ]
    },
    "developer": {
      "minimal": [
        "implementation"
      ],
      "standard": [
        "data"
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
    "实体状态怎么流转？",
    "触发条件、异常、授权和已有行为有什么变化？"
  ],
  "outputs": [
    "业务规则",
    "验收映射"
  ],
  "inputs": [
    "需求边界",
    "验收条件"
  ],
  "firstUse": [
    "2.5"
  ],
  "core": false,
  "prior": [
    40,
    "csu"
  ],
  "artifacts": [
    {
      "name": "entities.md",
      "headings": [
        "实体模型",
        "关系概览"
      ],
      "structure": [
        "entities",
        [
          "id",
          "attributes",
          "relationships"
        ]
      ],
      "note": "用 fenced yaml 或 json 的 entities 数组记录实体，每项含 id、attributes 数组、relationships 数组。属性写类型、约束、引用和默认值。"
    },
    {
      "name": "rules.md",
      "headings": [
        "业务规则",
        "规则摘要"
      ],
      "structure": [
        "rules",
        [
          "id",
          "condition",
          "logic",
          "onViolation",
          "source"
        ]
      ],
      "note": "用 fenced yaml 或 json 的 rules 数组记录规则。每项含稳定编号 BR1.1、适用条件、判断逻辑、失败行为及来源需求。字段 id、condition、logic、onViolation、source。"
    },
    {
      "name": "functional-spec.md",
      "headings": [
        "功能规格",
        "执行流程",
        "状态流转",
        "追溯关系"
      ],
      "note": "一个单元的业务行为以本文件为准。列用例顺序、状态转移、外部交互、异常与验收，并引用实体、规则和对应的 FR。"
    },
    {
      "name": "functional-design-questions.md"
    },
    {
      "name": "traceability.json"
    },
    {
      "name": "frontend-components.md",
      "optional": true,
      "headings": [
        "组件结构",
        "状态与交互",
        "接口与校验"
      ]
    }
  ],
  "summaryConfirmation": true
}
---

# 2.1 功能设计

## 阶段要求

按工作单元写出适用的实体、业务规则、状态流转和验收映射，引用对应的功能需求编号。

## 适用条件

工作单元变更新数据模型、复杂业务逻辑或业务规则。

## 执行方法

按领域词表统一状态和异常语义，逐单元写技术无关的实体、规则和行为。列使用场景的步骤与状态机，包含回滚、并发及幂等适用情况。规则引用验收或需求编号；界面组件引用 UX 决策。
