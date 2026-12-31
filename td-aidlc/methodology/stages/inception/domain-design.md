---
{
  "id": "1.5",
  "name": "领域设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "platform",
    "design"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "components.md",
    "type": "advisory",
    "maxIterations": 1,
    "related": [
      "decisions.md",
      "domain-design-questions.md",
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
        "migration"
      ]
    },
    "platform": {
      "minimal": [
        "resources"
      ],
      "standard": [
        "capacity"
      ],
      "comprehensive": [
        "resilience"
      ]
    },
    "design": {
      "minimal": [
        "journey"
      ],
      "standard": [
        "interaction"
      ],
      "comprehensive": [
        "accessibility"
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
    "组件和实体由谁拥有？",
    "哪些跨组件依赖需要调整，改变后如何保持兼容？"
  ],
  "outputs": [
    "组件职责",
    "数据归属"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
    "1.6",
    "1.7",
    "2.1",
    "2.5"
  ],
  "core": false,
  "prior": [
    40,
    "csu",
    "r"
  ],
  "artifacts": [
    {
      "name": "components.md",
      "headings": [
        "组件清单",
        "组件关系",
        "数据归属",
        "外部依赖",
        "设计依据"
      ],
      "labels": [
        "调用约束",
        "删除推演",
        "依赖与替身"
      ],
      "structure": [
        "components",
        [
          "id",
          "responsibilities",
          "depends_on",
          "external_dependencies",
          "entities"
        ]
      ],
      "note": "给出 fenced yaml 或 json 的对象，键 components 是数组，每项含 id、responsibilities、depends_on、external_dependencies、entities 字段。随后附组件图、数据归属和关键理由。YAML 块可以使用 JSON 语法。"
    },
    {
      "name": "decisions.md",
      "headings": [
        "架构决策"
      ],
      "note": "对涉及真实取舍且难以反转的决定记录背景、备选方案、选择理由、后果及涉及的需求编号。引用适用的已有决定。"
    },
    {
      "name": "domain-design-questions.md"
    },
    {
      "name": "traceability.json"
    }
  ],
  "protocols": [
    "evidence",
    "writing"
  ],
  "summaryConfirmation": true
}
---

# 1.5 领域设计

## 阶段要求

说明新组件、数据归属与依赖，记录设计决策并关联上游需求。

## 适用条件

新增或重划组件、逻辑构件、领域数据归属。

## 执行方法

沿用已确认的业务术语。边界或归属有歧义时，用实际业务场景和现有代码核对含义，按决策依赖逐轮澄清。 {{moduleDesign}} 重大接口分歧或用户要求比较时，先展示约束、依赖类别及示意调用。用 tools.explore_interfaces 的 fact 提供调用方、耦合、源码位置和约束。分别展示三个独立方案，比较深度、修改集中程度和可替换点位置，记录推荐和理由。代理不可用时由主对话补齐并说明。 用结构化组件目录明确职责、依赖、拥有的实体和外部系统，并从它画图。验证职责和数据归属，解释适用的循环依赖和术语差异。 在 decisions.md 记录涉及真实取舍且难以反转的设计，关联 FR 并说明备选方案、选择理由和后果。引用适用的术语及 ADR 路径，说明组件和数据归属的依据。

## 评审

{{moduleDesign}}结合实际调用方复核删除推演、依赖分类和备选方案。仅风格偏好给建议。
