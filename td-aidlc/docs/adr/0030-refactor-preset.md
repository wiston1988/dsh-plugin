# 纯重构优先匹配 refactor 预设

以变更目的判断是否属于纯重构。自然语言、`/aidlc`、`/refactor` 和用户从 `/architecture` 体检建议中明确选定实施的请求，统一优先为纯重构匹配 `refactor`。体检本身保持只读。改动规模和成本影响阶段选择，不再直接决定小型重构走 `express`、大型重构走 `feature`。

参照 [AWS 重构预设](https://github.com/awslabs/aidlc-workflows/blob/19a842d7b8e17156fddf07a0ceed489a0c7b603b/core/scopes/aidlc-refactor.md)，默认执行 1.1 逆向理解存量系统、1.3 需求分析、2.1 功能设计、2.5 编码计划、2.6 代码生成和 2.7 构建与测试。明确要保持的行为、目标结构和回归基线，按需执行 3.1 发布计划，实际发布由人工执行。

Composer 可根据风险和依赖增减阶段，遵循 ADR-0027 至 ADR-0029 的审批和必选阶段约束。涉及多个工作单元或跨模块契约时，按需补充领域设计、工作单元拆分和契约设计。
