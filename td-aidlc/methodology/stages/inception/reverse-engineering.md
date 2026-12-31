---
{
  "id": "1.1",
  "name": "逆向理解存量系统",
  "optional": true,
  "mode": "pipeline",
  "lead": "developer",
  "support": [
    "architect"
  ],
  "knowledge": {
    "developer": {
      "minimal": [
        "scan"
      ],
      "standard": [
        "structural-map"
      ],
      "comprehensive": [
        "drift"
      ]
    },
    "architect": {
      "minimal": [
        "boundary"
      ],
      "standard": [
        "dependency"
      ],
      "comprehensive": [
        "resilience"
      ]
    }
  },
  "questions": [
    "哪些已有模块、接口或调用链与改动直接相关？",
    "哪些结论有源码、配置或测试证据？"
  ],
  "outputs": [
    "现状与依赖"
  ],
  "firstUse": [
    "1.3",
    "1.5",
    "2.1",
    "2.5"
  ],
  "core": false,
  "prior": [
    40,
    "csu"
  ],
  "artifacts": [
    {
      "name": "business-overview.md",
      "headings": [
        "业务背景",
        "主要业务流程"
      ]
    },
    {
      "name": "architecture.md",
      "headings": [
        "架构概览",
        "模块职责",
        "交互时序"
      ],
      "note": "写出组件/系统职责和调用方式。交互时序用 Mermaid 或文本呈现，区分证据和推断。"
    },
    {
      "name": "code-structure.md",
      "headings": [
        "目录与模块",
        "实现惯例"
      ]
    },
    {
      "name": "api-documentation.md",
      "headings": [
        "接口清单",
        "调用约定"
      ]
    },
    {
      "name": "component-inventory.md",
      "headings": [
        "组件清单",
        "依赖与职责"
      ]
    },
    {
      "name": "technology-stack.md",
      "headings": [
        "技术栈及版本",
        "运行和构建工具"
      ]
    },
    {
      "name": "dependencies.md",
      "headings": [
        "内部依赖",
        "外部依赖"
      ]
    },
    {
      "name": "code-quality-assessment.md",
      "headings": [
        "现有验证",
        "风险和技术债"
      ]
    },
    {
      "name": "reverse-engineering-timestamp.md",
      "headings": [
        "扫描记录",
        "覆盖范围"
      ]
    }
  ],
  "protocols": [
    "reverse"
  ]
}
---

# 1.1 逆向理解存量系统

## 阶段要求

仅存量项目适用。扫描相关代码、依赖和现有测试，以证据描述现状。

## 适用条件

入口分流选择专项或完整逆向。

## 执行方法

按本次范围先 check_codekb。完整分析命中后自动推进，否则用 analyze_reverse 盘点构建入口、调用链、依赖、边界接口和测试。专项分析只写一份 reverse-engineering.md，引用可用的知识库证据。核对负责人产物后提交。
