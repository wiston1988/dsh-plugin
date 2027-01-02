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

## 评审

逐条检查负载、统计窗口、分母、目标和验收方式。找出在同一条件下不能同时成立的承诺，例如可用性目标高于不可绕过的依赖却没有替代路径。分开标明目标、实测和假设。

## 分步手册

1. 按单元收集现有服务指标、依赖承诺、数据分级和峰值负载。将观测基线、团队要求和拟议目标分列。

2. 逐项评估性能、安全、扩展、可靠性、可观测性与技术约束。识别关键旅程、故障域和不可接受的数据损失。

3. 询问缺失的业务阈值和代价，例如高峰变慢与拒绝请求哪个可接受。明确样本范围、时间窗口、百分位与例外。

4. 核实上下游目标能否同时达成。端到端耗时包含排队、依赖和重试，不可简单把各环节分位值相加。

5. 确认后给每个目标写出环境、负荷、指标、阈值、观测点和验证方法。记录技术约束的依据，未知基线列为待测。

6. 检查每项指标都有验收责任和失败判定，不适用的类别给出原因。交接冲突目标和待做的容量实验。

### 将质量诉求转成可测目标

先对照已批准 NFR、关键旅程、已有服务指标、团队实践和数据分级。已明确的阈值直接引用，单位不明、统计口径不同或承诺冲突时才问。例如“高峰也要快”需厘清请求被受理还是文件可下载，不能自行把两者等同。

| 目标 | 需要确认或查证的条件 | 验收依据 |
| --- | --- | --- |
| 性能 | 负载、数据量、预热、统计窗口、起止事件 | 分位时延、有效吞吐和失败率同时达标 |
| 安全 | 主体、对象归属、权限时点、数据边界 | 正向与拒绝样例，拒绝后无越权副作用 |
| 扩展 | 增长、突发持续时间、配额与热点 | 扩容生效时间和积压排空上限 |
| 可靠性 | 可用性分母、排除项、故障范围 | 恢复时间、允许丢失的数据窗口和恢复后对账 |
| 可观测性 | 用户影响、检测窗口、响应角色 | 可触发的告警、定位入口和解除条件 |

沿用来源编号，细分目标保留父项。未知基线单列测量计划，不用示例数值补填。技术选型只记录已有硬约束、备选、理由和验证缺口。交接前逐目标核对哪些可在构建期验证，哪些需要长时间观测或专用环境。
