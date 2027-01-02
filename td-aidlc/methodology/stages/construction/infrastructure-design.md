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

## 评审

逐环境核对所需资源、身份和配额。演练发布过程中一个故障域不可用的容量，检查制品能否定位、告警能否判定失败、回退后能否读取新数据。明确区分设计推算和实际开通证据。

## 分步手册

1. 盘点现有环境、部署脚本、网络边界、数据服务、配置来源和监控入口。确认哪些由本项目负责，哪些由平台提供。

2. 把逻辑组件映射到运行资源和故障域，按并发、数据增长、容灾目标和配额估算常态与峰值容量。

3. 澄清跨环境隔离、访问权限、备份保留和变更窗口。不把未核实的平台默认值当成承诺。

4. 确认后定义环境差异、依赖连通、身份、配置注入、密钥引用和资源生命周期。只记录引用与轮换方式，不记录密钥值。

5. 设计构建、检查、晋级、灰度和回退顺序，串起制品身份、审批点、健康信号与停止条件。验证备份能够在隔离环境恢复的方案。

6. 交接资源清单、监控和流水线设计，逐目标检查覆盖。记录需人工开通的前置项，本阶段不创建资源或部署。

### 将逻辑约束落实到环境

以现有部署清单和已确认的环境边界为准，按需读取 logical-components.md、各专题目标、契约和团队实践。为每个变化的组件说明当前资源、拟变更项、所属环境、网络路径、运行身份、配额、持久化位置和回退影响。区分本次新增、复用、需平台开通和需要替换的资源。复用已有资源时核实版本和剩余容量。

在 infrastructure-specification.md 走查常态、扩容过渡和单域失效。用资源替换演练检查数据是否随实例删除、备份能否恢复到兼容版本。monitoring-design.md 对照用户目标列出指标来源、窗口、阈值与告警动作。cicd-pipeline.md 从实际配置追踪触发条件、测试、凭据引用、制品标识、环境晋级与回退，区分现状和待补检查。

例如预发与生产使用不同身份来源，即使预发已连通也要单列生产授权缺口。只交接需要人工核实的资源与操作，禁止在设计阶段执行开通、变更或发布。
