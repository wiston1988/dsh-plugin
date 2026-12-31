---
{
  "artifacts": [
    {
      "name": "reverse-engineering.md",
      "headings": [
        "分析范围",
        "变更影响",
        "验证依据"
      ],
      "note": "只调查当前任务。分析范围写仓库、路径和代码版本。按需增列现有业务行为、核心调用链、现有契约。变更影响写涉及的上下游和风险。验证依据给出源码位置、测试及未查证事项，区分事实和推断。不重复词表和 ADR。"
    },
    {
      "name": "traceability.json",
      "note": "使用 coverage 数组，逐项覆盖 status 返回的 expectedTraceability，每个编号只写一条。OK 优先用本次提交的完整文件名，例如 {\"id\":\"FR1\",\"status\":\"OK\",\"target\":\"decisions.md\"}。正文编号仅支持 FR1、FR1.1、NFR1、NFR1.1、UX1.1.1、BR1.1、U1 对应的格式，且编号必须出现在本次产物中。自定义组件或决策编号请用其所在文件名。多个有效目标可用空白、逗号或顿号分隔。N/A 的 target 填不适用原因。Deferred 的 target 填当前路线中负责验证的后续阶段编号。"
    }
  ]
}
---

# 共享产物

专项逆向报告和跨阶段追溯记录共用的约定。
