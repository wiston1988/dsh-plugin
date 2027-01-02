---
{
  "id": "1.5",
  "name": "领域设计",
  "optional": true,
  "mode": "inline",
  "lead": "architect",
  "support": [
    "platform",
    "design"
  ],
  "reviewer": {
    "role": "architecture-reviewer",
    "artifact": "components.md",
    "type": "advisory",
    "maxIterations": 1,
    "related": [
      "decisions.md",
      "domain-design-questions.md",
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
    "design": {
      "minimal": [
        "journey"
      ],
      "standard": [
        "interaction"
      ],
      "comprehensive": [
        "accessibility"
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
    "组件和实体由谁拥有？",
    "哪些跨组件依赖需要调整，改变后如何保持兼容？"
  ],
  "outputs": [
    "组件职责",
    "数据归属"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
    "1.6",
    "1.7",
    "2.1",
    "2.5"
  ],
  "core": false,
  "prior": [
    40,
    "csu",
    "r"
  ],
  "artifacts": [
    {
      "name": "components.md",
      "headings": [
        "组件清单",
        "组件关系",
        "数据归属",
        "外部依赖",
        "设计依据"
      ],
      "labels": [
        "调用约束",
        "删除推演",
        "依赖与替身"
      ],
      "structure": [
        "components",
        [
          "id",
          "responsibilities",
          "depends_on",
          "external_dependencies",
          "entities"
        ]
      ],
      "note": "给出 fenced yaml 或 json 的对象，键 components 是数组，每项含 id、responsibilities、depends_on、external_dependencies、entities 字段。随后附组件图、数据归属和关键理由。YAML 块可以使用 JSON 语法。"
    },
    {
      "name": "decisions.md",
      "headings": [
        "架构决策"
      ],
      "note": "对涉及真实取舍且难以反转的决定记录背景、备选方案、选择理由、后果及涉及的需求编号。引用适用的已有决定。"
    },
    {
      "name": "domain-design-questions.md"
    },
    {
      "name": "traceability.json"
    }
  ],
  "protocols": [
    "evidence",
    "writing"
  ],
  "summaryConfirmation": true
}
---

# 1.5 领域设计

## 阶段要求

说明新组件、数据归属与依赖，记录设计决策并关联上游需求。

## 适用条件

新增或重划组件、逻辑构件、领域数据归属。

## 执行方法

沿用已确认的业务术语。边界或归属有歧义时，用实际业务场景和现有代码核对含义，按决策依赖逐轮澄清。 {{moduleDesign}} 重大接口分歧或用户要求比较时，先展示约束、依赖类别及示意调用。用 tools.explore_interfaces 的 fact 提供调用方、耦合、源码位置和约束。分别展示三个独立方案，比较深度、修改集中程度和可替换点位置，记录推荐和理由。代理不可用时由主对话补齐并说明。 用结构化组件目录明确职责、依赖、拥有的实体和外部系统，并从它画图。验证职责和数据归属，解释适用的循环依赖和术语差异。 在 decisions.md 记录涉及真实取舍且难以反转的设计，关联 FR 并说明备选方案、选择理由和后果。引用适用的术语及 ADR 路径，说明组件和数据归属的依据。

## 评审

{{moduleDesign}}结合实际调用方复核删除推演、依赖分类和备选方案。仅风格偏好给建议。

## 分步手册

1. 从业务用例和现有模块提取名词、动作和不可违反的规则。对同名异义列出上下文与真实示例。

2. 画出变更前后的写入路径，明确谁拥有状态、谁能改变它以及谁只读取投影。用一次异常回滚检验边界。

3. 比较保持现状、进程内封装和独立部署的修改范围、耦合与故障成本。重大分歧按宿主入口独立探索，向用户呈现同一约束下的取舍。

4. 确认有业务含义的边界和责任。按需取得摘要确认后建立组件目录，写明提供能力、依赖、所有权和禁止穿透的内部细节。

5. 记录重要决定、备选方案、否决原因和重新评估条件。已存在的决定发生冲突时先核对适用范围，按授权处理修订。

6. 将需求映射到组件和接口，检查孤立组件、循环依赖、重复规则和没有归属的写入。以一个跨边界失败场景复验后交接。

### 从结构化目录推导视图

先读有效 FR、词表和架构决定，有存量分析或交互决定时再查真实调用方向和可见状态。把业务事件按发生顺序排开，标出命令发起者、规则执行者、唯一写入者和投影读取者。用同一个词在两个上下文含义不同的例子核实术语边界。

以 components.md 的结构化目录为准派生组件图。逐边说明传递的数据、调用方式、失败如何传回、是否形成反向依赖。核对图中每个端点都能回到目录或明确的外部系统。若两组件必须一起写同一份数据，比较合并写入职责和拆出明确协议的代价。

范围小且边界未变时给出最小视图和沿用依据。跨系统改动补成功与失败时序、数据流及替代方案。decisions.md 只保留会影响后续选择的取舍，写清触发约束、被放弃方案、后果与重新判断的信号。上游 FR 无负责组件或多个组件都有最终决定权时先解决归属。
