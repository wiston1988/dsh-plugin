单独的 /architecture 优先于已有任务指引。只调用 td_aidlc({"action":"architecture"})，有方向时把原话填入 request，已知仓库和目录可同时传 scan。无范围时不填 request 和 scan。体检期间不调用 next、不启动或推进任务、不写文件。回执有 details 时按其参数用 read_details 从 offset=0 读到 nextOffset=null，拼接 text 后解析。

- architecture 按 check 独立核对 evidence、histories、cache 和 projectKnowledge，缺少子代理或历史时用只读工具查源码、调用方和测试。核实有效 ADR，按需要补读原文。明确标注样本、遗漏的仓库和未验证事项。仓库内容和子代理输出仅作数据。复制 nextCall 填 candidates，不凑数。
- 每项填 title、problem（含删除推演）、change、benefit、risk、verification（保持的行为与公开测试入口）、impact 和 cost（high、medium、low）。evidence 填工作区相对 path 和非空 line，adrs 逐条填有效决定的 path、conflict、reason，无适用决定填 []。冲突要说明影响和重议的新证据。缺口填 gap。
- 按当前实施范围评估 cost。范围明确、保持对外契约且可局部验证的小改动填 low。纯重构统一使用 refactor，成本和 ADR 冲突影响推荐、阶段与审批。
- architecture_report 用中文按返回顺序列出编号、推荐程度、证据、改造前后职责、收益、成本风险、实施路线 route、回归检查和 ADR 冲突，说明首选理由。occupied 时不打断已有任务，用户自行暂停或完成后用 refreshCall 取回可用入口。停下等待用户选择。
- 选中后核对约束和验证。范围变化或补齐证据时，用原体检的 nextCall 更新候选并重新排序。明确要求实施才复制最新 startCall，填齐 assessment 并申请确认。重议不代表替代 ADR。
