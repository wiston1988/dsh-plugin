---
{
  "id": "2.3",
  "name": "非功能设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "platform"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "performance-design.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "security-design.md",
      "scalability-design.md",
      "reliability-design.md",
      "observability-design.md",
      "logical-components.md",
      "nfr-design-questions.md",
      "traceability.json"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "objectives"
      ],
      "standard": [
        "resilience"
      ],
      "comprehensive": [
        "consistency"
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
    "每个非功能目标由哪个机制满足？",
    "机制自身故障时如何降级或恢复？"
  ],
  "outputs": [
    "非功能方案",
    "验证方法"
  ],
  "inputs": [
    "非功能目标"
  ],
  "firstUse": [
    "2.4",
    "2.5"
  ],
  "core": false,
  "prior": [
    40,
    "ve",
    "r"
  ],
  "artifacts": [
    {
      "name": "performance-design.md",
      "headings": [
        "性能方案",
        "指标与验证"
      ]
    },
    {
      "name": "security-design.md",
      "headings": [
        "安全方案",
        "风险与验证"
      ]
    },
    {
      "name": "scalability-design.md",
      "headings": [
        "扩展方案",
        "触发与验证"
      ]
    },
    {
      "name": "reliability-design.md",
      "headings": [
        "韧性与恢复",
        "故障验证"
      ]
    },
    {
      "name": "observability-design.md",
      "headings": [
        "日志指标与追踪",
        "告警设计"
      ]
    },
    {
      "name": "logical-components.md",
      "headings": [
        "逻辑组件",
        "边界与故障域"
      ]
    },
    {
      "name": "nfr-design-questions.md"
    },
    {
      "name": "traceability.json"
    }
  ],
  "summaryConfirmation": true
}
---

# 2.3 非功能设计

## 阶段要求

按工作单元把非功能目标落实到可验证的技术设计。

## 适用条件

非功能需求阶段执行且需要设计方案。

## 执行方法

对照历史技术取舍，逐目标映射缓存、限流、重试、超时、恢复、数据隔离和可观测方案，写清适用条件及失败处置。记录逻辑组件、故障域和验证证据，避免同一目标有互斥设计。
