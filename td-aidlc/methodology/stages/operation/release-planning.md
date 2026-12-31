---
{
  "id": "3.1",
  "name": "发布计划",
  "mode": "inline",
  "lead": "delivery",
  "support": [
    "operations"
  ],
  "reviewer": {
    "role": "delivery",
    "artifact": "发布计划.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": []
  },
  "knowledge": {
    "delivery": {
      "minimal": [
        "release"
      ],
      "standard": [
        "dependencies"
      ],
      "comprehensive": [
        "coordination"
      ]
    },
    "operations": {
      "minimal": [
        "signals"
      ],
      "standard": [
        "incident"
      ],
      "comprehensive": [
        "recovery"
      ]
    }
  },
  "questions": [
    "对每个应用先查配置加载代码、部署清单和版本差异，在 configReview 列出依据及全部变更键，无变更填无。新服务和迁移需追踪间接加载的模块、令牌、超时及默认值，核实旧服务仍需哪些键。",
    "按实际来源逐键填 environment 或 scm，每行一个应用、机房、环境和操作，禁止缩写或用等项代替。改值填修改，敏感值仅写引用。",
    "灰度、回滚、告警、巡检和补验分别检查什么？"
  ],
  "outputs": [
    "发布计划"
  ],
  "inputs": [
    "验证结果"
  ],
  "core": false,
  "prior": [
    50,
    "r"
  ],
  "artifacts": [
    {
      "name": "发布计划.md"
    }
  ],
  "protocols": [
    "release"
  ]
}
---

# 3.1 发布计划

## 阶段要求

根据已验收的需求、实现和测试证据填写发布计划。保留未验证风险及发布前补验安排，生成文档后结束。实际发布由人执行。

## 适用条件

测试结果已验收。

## 执行方法

对照 ADR 核实迁移顺序、兼容窗口与回滚限制。用 report 提交 summary 和 release，插件自动生成发布计划.md，禁止手工写入。从真实实现和测试证据填写发布计划，列出独立发布的前端、后端应用、SQL、配置、发布顺序、回滚条件、1/5/30 分钟监控及发布后跟进。负责人留空，实际结果由人工发布后取得。
