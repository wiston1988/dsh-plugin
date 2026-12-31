---
{
  "id": "1.4",
  "name": "细化原型",
  "optional": true,
  "mode": "inline",
  "lead": "design",
  "support": [
    "product"
  ],
  "reviewer": {
    "role": "product-lead",
    "artifact": "mockups.md",
    "type": "advisory",
    "maxIterations": 1,
    "related": [
      "interaction-spec.md",
      "design-system-mapping.md",
      "accessibility-checklist.md",
      "refined-mockups-questions.md"
    ]
  },
  "knowledge": {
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
    "product": {
      "minimal": [
        "elicitation"
      ],
      "standard": [
        "acceptance"
      ],
      "comprehensive": [
        "exceptions"
      ]
    },
    "product-lead": {
      "minimal": [
        "scope"
      ],
      "standard": [
        "consistency"
      ],
      "comprehensive": [
        "challenge"
      ]
    }
  },
  "questions": [
    "哪些屏幕和关键状态会改变？",
    "组件复用、交互顺序和无障碍限制有哪些？"
  ],
  "outputs": [
    "交互说明"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
    "2.1",
    "2.5"
  ],
  "core": false,
  "prior": [
    30,
    "iae"
  ],
  "artifacts": [
    {
      "name": "mockups.md",
      "headings": [
        "页面与状态",
        "交互说明"
      ]
    },
    {
      "name": "interaction-spec.md",
      "headings": [
        "交互决策",
        "状态流转"
      ],
      "note": "按功能需求组织交互规则。使用 UX1.1.1 标识界面决策并引用对应的 FR，记录信息来源、操作结果和异常状态。"
    },
    {
      "name": "design-system-mapping.md",
      "headings": [
        "组件映射"
      ]
    },
    {
      "name": "accessibility-checklist.md",
      "headings": [
        "无障碍检查"
      ]
    },
    {
      "name": "refined-mockups-questions.md"
    },
    {
      "name": "mockups-preview.html",
      "optional": true
    }
  ],
  "summaryConfirmation": true
}
---

# 1.4 细化原型

## 阶段要求

有界面时记录界面状态、异常交互、组件与无障碍需求。有接口交互图需求时可记录接口交互。

## 适用条件

涉及界面或需要明确接口交互体验。

## 执行方法

界面文案沿用词表定义的业务称呼，复用现有界面体系，覆盖加载、空、错误、权限不足和成功状态，将交互决策关联到对应的 FR。明确键盘、焦点及无障碍要求；有页面可提供独立 HTML 预览。
