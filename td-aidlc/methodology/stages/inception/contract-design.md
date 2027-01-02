---
{
  "id": "1.7",
  "name": "契约设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "platform"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "contract-summary.md",
    "type": "advisory",
    "maxIterations": 1,
    "related": [
      "contract-design-questions.md"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "contract"
      ],
      "standard": [
        "compatibility"
      ],
      "comprehensive": [
        "migration"
      ]
    },
    "platform": {
      "minimal": [
        "resources"
      ],
      "standard": [
        "capacity"
      ],
      "comprehensive": [
        "resilience"
      ]
    },
    "architecture-reviewer": {
      "minimal": [
        "contract"
      ],
      "standard": [
        "design"
      ],
      "comprehensive": [
        "failure"
      ]
    }
  },
  "questions": [
    "调用方、数据格式和异常语义是什么？",
    "新增字段、版本及迁移是否影响旧消费者？"
  ],
  "outputs": [
    "接口字段定义",
    "向后兼容性",
    "异常行为"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
    "2.1",
    "2.5"
  ],
  "core": false,
  "artifacts": [
    {
      "name": "contract-summary.md",
      "headings": [
        "接口概览",
        "契约定义",
        "兼容与失败行为"
      ],
      "labels": [
        "调用约束",
        "行为验证"
      ],
      "note": "按跨单元边界或对外使用者列接口，写请求、响应、版本、错误、鉴权和幂等约定。协议适用时内联 OpenAPI、AsyncAPI 或共享 schema。"
    },
    {
      "name": "contract-design-questions.md"
    }
  ],
  "protocols": [
    "writing"
  ],
  "summaryConfirmation": true
}
---

# 1.7 契约设计

## 阶段要求

有跨工作单元边界或外部 API 时明确契约、兼容要求和错误行为。

## 适用条件

存在跨工作单元集成点或供系统外消费的接口。

## 执行方法

{{moduleDesign}}字段和事件名称沿用词表，按消费者与提供方确认请求、响应、错误、鉴权、幂等、事件顺序、迁移和兼容性。约束能结构化就写协议定义。无跨单元边界且无外部入口时可跳过。

## 评审

{{moduleDesign}}核对契约与实际消费者的使用和测试入口一致。

## 分步手册

1. 从调用链识别外部入口与跨单元边界，列出提供方、消费者、历史版本和契约维护位置。只在确实没有边界时提出跳过。

2. 按同步请求、异步事件、批处理分别收集样例。比较缺省、空值、精度、时区、分页和权限上下文的既有约定。

3. 澄清会改变消费方行为的错误类型、重试、幂等有效期和事件顺序。用超时后重复请求检查是否会造成二次写入。

4. 按适用确认流程生成契约摘要，列出请求、响应、状态码、业务错误、鉴权和副作用。已有结构化定义时注明版本及对应字段。

5. 用新旧两端交叉验证兼容性，检查未知枚举、字段删除、旧消息重放和回滚。保留成功与失败示例并说明契约测试入口。

6. 逐条核对消费者处理和生产者承诺，交接升级次序、兼容窗口和仍需外部确认的假设。

### 按边界核对协议

从已确认需求、现有公开定义和调用样例起步。已拆单时按依赖图逐边核对，没有单元间调用也要检查外部 API。记录提供方、全部已知消费者、版本及定义的维护位置。未知消费者保留为兼容风险。按本轮允许的文件在 contract-summary.md 引用或内嵌规范片段，不另建未授权文件。

| 边界 | 至少走查的情形 |
| --- | --- |
| 同步接口 | 必填与可空、认证失败、资源不存在、冲突、限流、超时后结果未知 |
| 事件 | 事件标识、分区与顺序、重复、旧消息、消费失败和再次投递 |
| 批量交换 | 编码、时区、精度、空批次、部分失败、断点续传与对账 |

精简场景保留一组可复现的请求、响应和失败。多端协作补生产端与消费端的契约测试和切换顺序。涉及版本演进时，分别试旧读新写、新读旧写和回退后重放，说明破坏性变化、停用旧版本的证据与重试预算。若需要用户选择，说明哪类现有调用会改变以及迁移代价。
