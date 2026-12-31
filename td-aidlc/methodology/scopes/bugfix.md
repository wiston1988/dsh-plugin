---
{
  "id": "bugfix",
  "order": 2,
  "summaryConfirmation": false,
  "reviewCap": "advisory",
  "depth": "minimal",
  "label": "缺陷修复",
  "description": "恢复已有行为，查证偏差并验证回归。",
  "hints": [
    "异常现场",
    "历史回归",
    "复现证据"
  ],
  "excludes": "预期行为本身改变",
  "stages": [
    "2.5",
    "2.6",
    "2.7"
  ],
  "lightweight": true,
  "collaborators": false
}
---

# 缺陷修复

最简策略：按需求覆盖已知缺陷并验证回归。
