---
{
  "id": "2.1",
  "name": "功能设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "developer"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "entities.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "rules.md",
      "functional-spec.md",
      "functional-design-questions.md",
      "traceability.json"
    ]
  },
  "knowledge": {
    "architect": {
      "minimal": [
        "boundary"
      ],
      "standard": [
        "domain"
      ],
      "comprehensive": [
        "consistency"
      ]
    },
    "developer": {
      "minimal": [
        "implementation"
      ],
      "standard": [
        "data"
      ],
      "comprehensive": [
        "concurrency"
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
    "实体状态怎么流转？",
    "触发条件、异常、授权和已有行为有什么变化？"
  ],
  "outputs": [
    "业务规则",
    "验收映射"
  ],
  "inputs": [
    "需求边界",
    "验收条件"
  ],
  "firstUse": [
    "2.5"
  ],
  "core": false,
  "prior": [
    40,
    "csu"
  ],
  "artifacts": [
    {
      "name": "entities.md",
      "headings": [
        "实体模型",
        "关系概览"
      ],
      "structure": [
        "entities",
        [
          "id",
          "attributes",
          "relationships"
        ]
      ],
      "note": "用 fenced yaml 或 json 的 entities 数组记录实体，每项含 id、attributes 数组、relationships 数组。属性写类型、约束、引用和默认值。"
    },
    {
      "name": "rules.md",
      "headings": [
        "业务规则",
        "规则摘要"
      ],
      "structure": [
        "rules",
        [
          "id",
          "condition",
          "logic",
          "onViolation",
          "source"
        ]
      ],
      "note": "用 fenced yaml 或 json 的 rules 数组记录规则。每项含稳定编号 BR1.1、适用条件、判断逻辑、失败行为及来源需求。字段 id、condition、logic、onViolation、source。"
    },
    {
      "name": "functional-spec.md",
      "headings": [
        "功能规格",
        "执行流程",
        "状态流转",
        "追溯关系"
      ],
      "note": "一个单元的业务行为以本文件为准。列用例顺序、状态转移、外部交互、异常与验收，并引用实体、规则和对应的 FR。"
    },
    {
      "name": "functional-design-questions.md"
    },
    {
      "name": "traceability.json"
    },
    {
      "name": "frontend-components.md",
      "optional": true,
      "headings": [
        "组件结构",
        "状态与交互",
        "接口与校验"
      ]
    }
  ],
  "summaryConfirmation": true
}
---

# 2.1 功能设计

## 阶段要求

按工作单元写出适用的实体、业务规则、状态流转和验收映射，引用对应的功能需求编号。

## 适用条件

工作单元变更新数据模型、复杂业务逻辑或业务规则。

## 执行方法

按领域词表统一状态和异常语义，逐单元写技术无关的实体、规则和行为。列使用场景的步骤与状态机，包含回滚、并发及幂等适用情况。规则引用验收或需求编号；界面组件引用 UX 决策。

## 评审

用一个合法转换和一个拒绝场景交叉核对实体、规则编号、状态表与交互决定。检查守卫条件重叠、不可达状态和拒绝后残留的写入。不要把尚未选择的技术方案当作业务规则。

## 分步手册

1. 按单元装载需求、交互、组件和契约，核对前置决定及复用材料。区分业务状态与界面暂态。

2. 从入口到结果列出参与实体、标识、约束和状态所有者。确定哪些规则可由事实推导，哪些必须由业务裁决。

3. 画出主路径和拒绝路径，逐个检查前置条件、权限、校验顺序、并发和重复请求。用临界值或冲突输入检验规则优先级。

4. 对照原答确认行为差异。需要确认时先处理摘要，再完成实体、规则和功能规格。界面变化标记组件事件、可见性和恢复状态。

5. 把规则写成可执行示例，检查非法转换不会产生部分副作用。跨单元行为核对调用顺序、失败补偿和终态。

6. 交接每项验收对应的规则、输入、输出和异常结果，隔离技术选型与业务语义，标明尚未验证的依赖。

### 从已确认行为生成规格

按当前单元对照需求、单元验收与领域组件。有契约时读取错误和重试语义，有交互设计时读取 UX 决定、组件映射和无障碍检查。只补问上游无法确定的行为。例如取消与发货同时到达时，先查已确认的优先级，再判断是否还需要裁决。只允许收集问题时停在问题文件。已确认后直接从有效原答生成，避免重开访谈。

在 entities.md 的 entities 中确定标识、约束和关系，在 rules.md 的 rules 中为每项规则给出条件、动作、拒绝结果和来源。两份文件各保留一个规定的数据块，图和例子由数据块推导。functional-spec.md 负责操作顺序与状态流转，逐行对照原状态、事件、守卫条件、目标状态、副作用、失败后状态及规则编号。重复事件也要有结果。

以取消订单为例，成功只产生一次取消记录，重复请求返回既有结果，发货后拒绝时不得新增退款。用边界时序检查这些规则是否互斥且覆盖所有可达状态。界面单元按需提供 frontend-components.md，注明输入、输出、交互和错误恢复。没有持久化实体的单元说明原因，遵守本轮文件和结构要求，不虚构实体。
