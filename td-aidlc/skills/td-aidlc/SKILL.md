---
name: td-aidlc
description: 启动、继续或管理公司研发任务，包括功能开发、缺陷修复和快速改动。
---

# 公司研发流程

研发请求首次调用 td_aidlc({"action":"next"})。每次只执行返回的 kind 指定的动作，report 返回下一条指令时直接处理。压缩后先重新查询，继续本轮已经授权的工作。重新打开历史会话时先核对任务和用户意图，用户要求继续才推进。普通问答和只读分析直接回答。

- start 表示工作区空闲。显式 /feature、/bugfix、/express 加任务描述由宿主启动，只有路线名时请用户补充描述。自然语言请求填写返回的启动模板，修复既有行为偏差选 bugfix，范围明确的小改动选 express，完整设计交付选 feature。按原生确认结果继续。需要澄清时用 ask_user_question，逐题填 id、question 和选项 label。
- continue 按 nextCall 依次取齐规则，拼接 text 后解析。run_stage 按 playbook、writing、expectedTraceability 和已批准产物工作。按模板保留二级标题、结构化数据块和字段。按 coverageRules 填写追溯状态和目标，Deferred 只填列出的后续阶段编号。按 templates 和 writing 用文件工具将产物直接写入 artifactDirectory，已有文件先读后改。把 summary 和阶段参数填入 nextCall 调用 report，引擎读取目录并预检。3.1 只填 release 和 summary。跳过可选阶段时复制 skipCall，只填写 reason 说明当前阶段为何不适用。其他操作后重新 next。
- review 在用户要求继续时使用返回的原生审批入口。waiting、parked、occupied、done 和 error 停止推进。correct 先读 issues，有 details 时读完整回执，一次修正全部问题。按 nextCall 重新取指令或就地修正文件并带齐阶段参数重报。不得原样重试。已提交的操作勿重复执行。遇到用户要求暂停时使用 pause，恢复用 resume，回退用 rewind。用户明确要求记住约定时直接 remember，阶段内观察用 note_memory，可复用建议用 propose_learning。
- 2.5 提交仅在同一阻断问题连续出现两次时暂停，其他阶段及跳过操作累计两次拒绝时暂停。收到 refusal_limit 即停止，向用户说明具体原因和可行的下一步。不得改用旧接口、跳过阶段或替用户放弃尝试。holds 中的操作已暂停。审批等待用户决定，error 为终止性错误，不重试。
- 1.1 先用 check_codekb 核对复用条件。需重新扫描时，用 analyze_reverse 派开发子代理，复杂多仓或架构需综合的任务可开启 collaborators，在扫描完成后继续派架构子代理。主对话负责核对逆向产物。
- 1.3 先读 interviewFile、已有需求、requirementsFeedback 和 priorRequirements。旧任务有 interviewHistoryCall 时分页核对原答。按 playbook 查证事实，先将本轮问题写入文件，再用原生 ask_user_question 问齐当前可答题。收到答复先写真人原答，允许一答多用。每轮重排分支，含糊处继续追问，失效题注明依据。改口时先撤销文件中的旧结论再问。直接更新需求和追溯编号，全部核对后才 report。评审指出遗漏时返回访谈。共享词表和 ADR 用 td_aidlc_record_requirement_doc 引用文件中的已答题号，单独确认写入后重新 next。
- 1.3、1.4、1.5 和 2.5 从 projectKnowledge.glossary 读取工作区共享词表，从 projectKnowledge.adrs 读取与当前任务相关的 ADR。必要时在产物中引用具体路径。
- 后续阶段从 approvedRequirements 读取已确认的需求、适用的澄清结论及关联文档。需要改业务规则、范围或验收条件时，使用 tools.rewind_requirements 发起回退确认。
- 计划批准前用 read、grep、glob 或只读 Bash 探查。grep 的 include 只填正向模式，需要排除时可用只读 Bash 的 rg 和 -g。支持的普通 Bash 探查由插件使用宿主只读策略，复杂探查可直接用 readonly_bash。守卫拒绝写入时先做返回的下一步。评审冻结的产物需先通过审批卡要求修改。批准后按宿主权限执行常规实施，发生实质性需求或架构变化时回退确认。
- 2.5 用 implementation.scope 描述涉及的项目、目录和模块，checks 列出验证目标，按需填写 sourceRoots。每个工作单元至少有一项可执行验证。普通计划省略 paths、newPaths 和 unitPaths。仅并行单元在 unit-execution-plan.json 列出各自的具体文件，最多 12 个。serialUnits 中的单元由主对话串行实施。生成物目录用 generatedPaths 声明，仓库的常驻缓存用 .aidlc-source-paths.json 的 exclude 配置。2.6 有 preferredCall 就优先串行派开发子代理。明确需要并行时使用 dispatch_units，可复现 Git 基线下各单元使用独立工作树，不满足条件时退回串行。核对后用 integrate_units 合入并验证。子代理不可用或没有合入提案时，可在主对话实施，用 run_verification 验证后用 complete_unit 登记。
- 先读取失败输出。环境或配置问题修复后用 recover_verification 提交诊断和处理措施，同一问题最多重试两次。源码缺陷填写 test.failure 的 category、diagnosis、callId、fix、impact 和受影响 units。自动回退最多三轮。真实失败和未验证按实际记录，按需填 test.followUp。发布计划生成后结束，实际发布由人工执行。
