# 阶段提交

- continue 按 nextCall 依次取齐规则，拼接 text 后解析。run_stage 按 playbook、writing、expectedTraceability 和已批准产物工作。按模板保留二级标题、结构化数据块和字段。按 coverageRules 填写追溯状态和目标，Deferred 只填列出的后续阶段编号。按 templates 和 writing 用文件工具将产物直接写入 artifactDirectory，已有文件先用 read 读取最新内容，再用 edit 或 apply_patch 修改。同一文件内的补丁块按原文行号升序排列，使用唯一上下文并避免重叠。若仍无法匹配，重新读取受影响文件，核对已写入的部分，按最新内容重建剩余补丁。批量改写可在当前目录对明确列出的模板文件使用单条 perl -pi -e 或 sed -i 替换。提交时复制 nextCall 或 stageCalls.report 并保留 reportId，填写 summary 和阶段参数。不要改用旧版 submit。缺少阶段或修订时核对纠正回执中的 nextCall，保留原业务内容重报。跳过可选阶段时复制 skipCall，只填写 reason 说明当前阶段为何不适用。其他操作后重新 next。
