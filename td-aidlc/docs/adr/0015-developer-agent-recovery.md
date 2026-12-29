# 编码由开发子代理实施，调用失败后由用户决定是否接管

编码计划获批后，所有路线均由开发子代理实施。没有拆分工作单元时，按整项任务派发。无法并行或无法建立独立工作树时仍派发串行子代理，主代理负责调度、核对、合入和组织验证。这样可以避免把并行条件误作派发前提。

子代理调用失败时，精简上下文重试一次。再次失败后，说明原因，由用户选择授权主代理接管本次编码或暂缓处理，记录失败和决定。暂缓的工作保留未完成状态。此例外依据 [AWS 通用子代理恢复协议](https://github.com/awslabs/aidlc-workflows/blob/4ca179d6ead54da0b79954b9533f276732427f89/core/aidlc-common/protocols/stage-protocol-ensemble.md#L73-L79)，不扩大已批准的实施范围。

编码任务明确失败时，按 [AWS 构建阶段失败处理协议](https://github.com/awslabs/aidlc-workflows/blob/4ca179d6ead54da0b79954b9533f276732427f89/core/aidlc-common/protocols/stage-protocol-construction.md#L144-L152) 暂停并请用户决定重试、跳过或暂停构建。并行批次先等待其他单元返回，保留成功成果和失败现场。仅重试失败单元，已有工作树继续复用。跳过时记录原因，暂停后可恢复。构建与测试阶段的验证失败仍单独处理。
