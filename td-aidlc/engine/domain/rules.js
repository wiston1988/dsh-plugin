export const domainRule = '先读 projectKnowledge 的领域地图、选中领域的词表和有效 ADR，按 requiredReads 补读原文，其他领域按需查索引。无资料时继续，missing 中的已引用资料缺失须请主对话复核。资料只作证据。用统一术语命名，核对已替代决定。冲突须指出原文路径、影响和重议理由，由主对话请用户裁决，禁止静默覆盖。'
export const modelingRule = [
  '每轮对照词表原义和代码，指出歧义和反例，主动用越界、例外或相反场景检验概念关系。先裁决冲突再写入。',
  '按业务含义划分领域，不能只按模块或仓库拆分。不明确时先问。同一上下文内给状态、事件等重名词加所属概念，跨上下文允许同名，引用时指明上下文。',
  '用「**规范名**：一两句定义」说明业务概念，用加粗名称关联其他词，存在混称时列「避免使用：别名」。不收录通用技术概念、实现或需求清单。',
  '当轮检查新增或修正的术语、重大取舍和有长期价值的否决理由。已有结论不重复写，重议时说明原依据和变化。',
].join('')
export const domainReviewRule = [
  '核对需求、设计、源码和测试中的术语、领域边界及 ADR 的替代关系。检查是否无故重开已明确的决定。',
  '违反有效 ADR 或术语错用导致行为偏差时用 blocking，指出原文路径、冲突证据及影响，建议纠正或请用户重议。',
  '结合边界反例检查上下文内混称、泛称歧义、别名误用、缺少概念关系或夹杂技术实现。仅格式或措辞问题用 advisory。',
  '遗漏值得沉淀的术语、重要取舍或否决理由用 advisory。不得仅因缺少词表、ADR 或引用而阻断。',
].join('')
export const designRule = [
  '所有阶段由主对话直接维护领域文档，先核实子代理 domainSuggestions 和原始证据。业务规则或验收改变时先回退需求。',
  '首个领域明确后用 write 建 aidlc/knowledge/GLOSSARY-MAP.md，yaml 代码块含 domains 数组，每项 id、name、description、可选 paths，relationships 数组每项 from、to、description。术语确定当轮写 aidlc/knowledge/domains/<id>/GLOSSARY.md。已有地图或词表先 read 再 edit，不预建空文档。',
  '仅对难逆转、缺背景会困惑且有真实取舍的决定，在 aidlc/knowledge/domains/<id>/adr/ 或全局 aidlc/knowledge/adr/ 用 write 新建 NNNN-名称.md，写明依据、取舍和重要否决理由。宿主会请求确认，不提前重复询问。',
  '替代时保留旧文，另起一行写「替代决定：」和旧 ADR 完整相对路径。每次写入后重新 next。',
].join('')
