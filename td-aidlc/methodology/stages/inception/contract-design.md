---
{
  "id": "1.7",
  "name": "契约设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "platform"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "contract-summary.md",
    "type": "advisory",
    "maxIterations": 1,
    "related": [
      "contract-design-questions.md"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "contract"
      ],
      "standard": [
        "compatibility"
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
    "调用方、数据格式和异常语义是什么？",
    "新增字段、版本及迁移是否影响旧消费者？"
  ],
  "outputs": [
    "接口字段定义",
    "向后兼容性",
    "异常行为"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
    "2.1",
    "2.5"
  ],
  "core": false,
  "artifacts": [
    {
      "name": "contract-summary.md",
      "headings": [
        "接口概览",
        "契约定义",
        "兼容与失败行为"
      ],
      "labels": [
        "调用约束",
        "行为验证"
      ],
      "note": "按跨单元边界或对外使用者列接口，写请求、响应、版本、错误、鉴权和幂等约定。协议适用时内联 OpenAPI、AsyncAPI 或共享 schema。"
    },
    {
      "name": "contract-design-questions.md"
    }
  ],
  "protocols": [
    "writing"
  ],
  "summaryConfirmation": true
}
---

# 1.7 契约设计

## 阶段要求

有跨工作单元边界或外部 API 时明确契约、兼容要求和错误行为。

## 适用条件

存在跨工作单元集成点或供系统外消费的接口。

## 执行方法

{{moduleDesign}}字段和事件名称沿用词表，按消费者与提供方确认请求、响应、错误、鉴权、幂等、事件顺序、迁移和兼容性。约束能结构化就写协议定义。无跨单元边界且无外部入口时可跳过。

## 评审

{{moduleDesign}}核对契约与实际消费者的使用和测试入口一致。
