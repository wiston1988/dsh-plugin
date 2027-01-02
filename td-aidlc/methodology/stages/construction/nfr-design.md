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

## 分步手册

1. 逐项读取非功能目标、实体和契约，标明关键链路、瓶颈候选、信任边界和单点故障。

2. 为每个目标列举最小方案与增强方案。比较缓存带来的陈旧、重试放大、限流误伤和冗余成本，明确约束。

3. 用依赖超时、部分写入、热点突增和凭证轮换演练。对数据陈旧窗口、降级能力等业务取舍先澄清。

4. 确认后分配各层超时和容量预算，定义隔离点、熔断与恢复条件。将访问控制、加密、日志脱敏和告警绑定到实际组件。

5. 逐目标写出设计、失败模式、验证负载和预期观测。检查降级不绕过权限，恢复不会重复处理已生效请求。

6. 核对逻辑组件与技术决定，将尚需压测、故障演练或环境开通的事项交给基础设施与测试阶段。
