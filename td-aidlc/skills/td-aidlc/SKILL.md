---
name: td-aidlc
description: 启动、继续或管理公司研发任务，包括功能开发、缺陷修复和快速改动。
---

# 公司研发流程

研发请求首次调用 td_aidlc({"action":"next"})。每次只执行返回的 kind 指定的动作，report 返回下一条指令时直接处理。压缩后先重新查询，继续本轮已经授权的工作。重新打开历史会话时先核对任务和用户意图，用户要求继续才推进。普通问答和只读分析直接回答。

- start 表示工作区空闲。显式 /feature、/bugfix、/express 加任务描述由宿主启动，只有路线名时请用户补充描述。自然语言请求填写返回的启动模板，修复既有行为偏差选 bugfix，范围明确的小改动选 express，完整设计交付选 feature。按原生确认结果继续。需要澄清时用 ask_user_question，逐题填 id、question 和选项 label。
- continue 按 nextCall 依次取齐规则，拼接 text 后解析。run_stage 按 playbook、writing、expectedTraceability 和已批准产物工作。保留模板中的任务、阶段、修订和二级标题，填写正文和 summary。可写入 draftDirectory，改用 draftArtifacts 传文件名。跳过可选阶段用返回的 skipCall 填理由。report 只提交一次，按返回的新指令继续。其他操作后重新 next。
- review 在用户要求继续时使用返回的原生审批入口。waiting、parked、occupied、done 和 error 停止推进。correct 先读 issues，按修正指引处理，过期时重新 next。已提交的操作勿重复执行。遇到用户要求暂停时使用 pause，恢复用 resume，回退用 rewind。用户明确要求记住约定时直接 remember，阶段内观察用 note_memory，可复用建议用 propose_learning。
- 1.3 使用当前指令的访谈工具查证、逐轮澄清和当轮写入经确认的项目词表或 ADR。每轮或文档写入后重新调用 next，使用新修订号。恢复访谈时按 interviewHistoryCall 读取此前的真人答案。有 priorRequirements 时先读上一版需求，保留未受影响的决定。访谈收敛后再按最新修订提交 1.3 产物。
- 1.3、1.4、1.5 和 2.5 从 projectKnowledge.glossary 读取工作区共享词表，从 projectKnowledge.adrs 读取与当前任务相关的 ADR。必要时在产物中引用具体路径。
- 后续阶段从 approvedRequirements 读取已确认的需求、适用的澄清结论及关联文档。需要改业务规则、范围或验收条件时，使用 tools.rewind_requirements 发起回退确认。
- 计划批准前用 read、grep、glob、readonly_bash 探查。批准后按宿主权限直接用 Bash 和文件工具创建目录、复制迁移、准备依赖、编码、格式化、构建和修复。自行处理可恢复问题，避免把常规命令交给用户。记录关联变更和偏差，实质性需求或架构改变时回退确认。
- 按依赖实施 readyUnits，适合并行且有明确范围时可 dispatch_units，核对后 integrate_units。使用 run_verification 取得验证证据，完成单元用 complete_unit。先读失败输出，环境或配置问题修复后使用 recover_verification 提交诊断和处理措施，同一问题最多重试两次。源码缺陷填写 test.failure 的 category、diagnosis、callId、fix、impact 和受影响 units。自动回退最多三轮，按 repair 修复后重新验证。修法不明、重试耗尽时汇报诊断并请用户决策。真实失败和未验证项按实际记录，按需填 test.followUp。发布计划生成后结束，实际发布由人工执行。
