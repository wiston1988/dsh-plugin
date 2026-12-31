---
{
  "id": "refactor",
  "order": 1,
  "summaryConfirmation": true,
  "reviewCap": "adversarial",
  "depth": "minimal",
  "label": "代码重构",
  "description": "保持可观察行为和对外契约，改善内部结构。",
  "hints": [
    "提取职责",
    "简化代码",
    "消除重复"
  ],
  "excludes": "修复行为偏差或引入新行为",
  "stages": [
    "1.1",
    "1.3",
    "2.1",
    "2.5",
    "2.6",
    "2.7"
  ],
  "lightweight": false,
  "collaborators": false
}
---

# 代码重构

保持外部行为。先在原实现上补齐特征测试并验证基线，再实施重构，使用相同命令复验，禁止放宽断言。
