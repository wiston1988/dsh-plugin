---
{
  "id": "2.4",
  "name": "基础设施设计",
  "optional": true,
  "mode": "inline",
  "lead": "platform",
  "support": [
    "devsecops",
    "compliance"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "infrastructure-specification.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "monitoring-design.md",
      "cicd-pipeline.md",
      "infrastructure-design-questions.md",
      "traceability.json"
    ]
  },
  "knowledge": {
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
    "各环境已有资源和网络限制是什么？",
    "有哪些配置、依赖、监控或备援变更？"
  ],
  "outputs": [
    "资源与环境"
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
    "csu",
    "r"
  ],
  "artifacts": [
    {
      "name": "infrastructure-specification.md",
      "headings": [
        "部署拓扑与环境",
        "资源清单",
        "安全与变更"
      ]
    },
    {
      "name": "monitoring-design.md",
      "headings": [
        "监控信号",
        "告警与响应"
      ]
    },
    {
      "name": "cicd-pipeline.md",
      "headings": [
        "现有流水线",
        "验证与回滚"
      ]
    },
    {
      "name": "infrastructure-design-questions.md"
    },
    {
      "name": "traceability.json"
    }
  ],
  "summaryConfirmation": true
}
---

# 2.4 基础设施设计

## 阶段要求

按工作单元说明需要改变的资源、环境、监控和流水线依赖，记录验证方式。

## 适用条件

涉及新资源、部署拓扑、监控或基础设施显著变化。

## 执行方法

核对已有部署与隔离决定，将非功能设计映射到环境、网络、依赖、监控和资源；记录权限与配置来源。流水线文档只写项目已有路径和所需核验；业务发布由人工执行。
