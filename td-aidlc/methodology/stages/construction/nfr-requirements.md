---
{
  "id": "2.2",
  "name": "非功能需求",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "devsecops",
    "compliance",
    "quality"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "performance-requirements.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "security-requirements.md",
      "scalability-requirements.md",
      "reliability-requirements.md",
      "observability-requirements.md",
      "tech-stack-decisions.md",
      "nfr-requirements-questions.md",
      "traceability.json"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "objectives"
      ],
      "standard": [
        "dependency"
      ],
      "comprehensive": [
        "resilience"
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
    },
    "compliance": {
      "minimal": [
        "inventory"
      ],
      "standard": [
        "controls"
      ],
      "comprehensive": [
        "audit"
      ]
    },
    "quality": {
      "minimal": [
        "strategy"
      ],
      "standard": [
        "measurement"
      ],
      "comprehensive": [
        "reliability"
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
    "指标的单位、测试环境、负荷和阈值是什么？",
    "权限、数据保护、恢复和告警有哪些约束？"
  ],
  "outputs": [
    "非功能目标"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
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
      "name": "performance-requirements.md",
      "headings": [
        "性能目标",
        "验收方法"
      ]
    },
    {
      "name": "security-requirements.md",
      "headings": [
        "威胁与约束",
        "安全需求与验收"
      ]
    },
    {
      "name": "scalability-requirements.md",
      "headings": [
        "容量与扩展目标",
        "验收方法"
      ]
    },
    {
      "name": "reliability-requirements.md",
      "headings": [
        "可用性与恢复目标",
        "验收方法"
      ]
    },
    {
      "name": "observability-requirements.md",
      "headings": [
        "信号与告警目标",
        "验收方法"
      ]
    },
    {
      "name": "tech-stack-decisions.md",
      "headings": [
        "技术选型",
        "选型理由"
      ]
    },
    {
      "name": "nfr-requirements-questions.md"
    },
    {
      "name": "traceability.json"
    }
  ],
  "summaryConfirmation": true
}
---

# 2.2 非功能需求

## 阶段要求

按工作单元确定适用的性能、安全、扩展性、可靠性、可观测性目标，以及技术约束。

## 适用条件

适用非功能要求或需要技术栈决定。

## 执行方法

继承适用 ADR 的约束，逐单元检查性能、安全、容量、可靠性、可观测性及技术选型。定量给出环境、负荷、基线、目标、验证方法。没有相关目标的维度说明适用性。
