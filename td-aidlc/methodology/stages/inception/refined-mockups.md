---
{
  "id": "1.4",
  "name": "细化原型",
  "optional": true,
  "mode": "inline",
  "lead": "design",
  "support": [
    "product"
  ],
  "reviewer": {
    "role": "product-lead",
    "artifact": "mockups.md",
    "type": "advisory",
    "maxIterations": 1,
    "related": [
      "interaction-spec.md",
      "design-system-mapping.md",
      "accessibility-checklist.md",
      "refined-mockups-questions.md"
    ]
  },
  "knowledge": {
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
    "product": {
      "minimal": [
        "elicitation"
      ],
      "standard": [
        "acceptance"
      ],
      "comprehensive": [
        "exceptions"
      ]
    },
    "product-lead": {
      "minimal": [
        "scope"
      ],
      "standard": [
        "consistency"
      ],
      "comprehensive": [
        "challenge"
      ]
    }
  },
  "questions": [
    "哪些屏幕和关键状态会改变？",
    "组件复用、交互顺序和无障碍限制有哪些？"
  ],
  "outputs": [
    "交互说明"
  ],
  "inputs": [
    "需求边界"
  ],
  "firstUse": [
    "2.1",
    "2.5"
  ],
  "core": false,
  "prior": [
    30,
    "iae"
  ],
  "artifacts": [
    {
      "name": "mockups.md",
      "headings": [
        "页面与状态",
        "交互说明"
      ]
    },
    {
      "name": "interaction-spec.md",
      "headings": [
        "交互决策",
        "状态流转"
      ],
      "note": "按功能需求组织交互规则。使用 UX1.1.1 标识界面决策并引用对应的 FR，记录信息来源、操作结果和异常状态。"
    },
    {
      "name": "design-system-mapping.md",
      "headings": [
        "组件映射"
      ]
    },
    {
      "name": "accessibility-checklist.md",
      "headings": [
        "无障碍检查"
      ]
    },
    {
      "name": "refined-mockups-questions.md"
    },
    {
      "name": "mockups-preview.html",
      "optional": true
    }
  ],
  "summaryConfirmation": true
}
---

# 1.4 细化原型

## 阶段要求

有界面时记录界面状态、异常交互、组件与无障碍需求。有接口交互图需求时可记录接口交互。

## 适用条件

涉及界面或需要明确接口交互体验。

## 执行方法

界面文案沿用词表定义的业务称呼，复用现有界面体系，覆盖加载、空、错误、权限不足和成功状态，将交互决策关联到对应的 FR。明确键盘、焦点及无障碍要求；有页面可提供独立 HTML 预览。

## 评审

从用户任务出发，对照原答、UX 编号、组件映射和无障碍要求，检查拒绝与恢复路径。有预览时核对状态链接、外部依赖和内容安全策略。预览是可选材料，纯接口场景核对成功及错误样例，按建议式评审反馈。

## 分步手册

1. 读取需求编号、已有页面、设计系统和设备约束。列出用户从入口到完成任务的最短路径，标记当前页面可复用组件。

2. 比较角色、数据量与设备差异。只询问会改变信息层次、交互步骤或敏感内容可见性的选择。

3. 用一条具体任务走查原答，确认返回、取消、超时和重复点击的结果。先按本轮要求确认摘要。

4. 按屏幕绘制布局和操作顺序。把输入、校验、加载、空结果、失败重试、权限不足和成功反馈映射到组件及需求。

5. 为窄屏、键盘和读屏用户检查焦点路径、错误关联、对比度和动态反馈。允许生成预览时只用示例数据，不访问真实业务服务。

6. 交接状态转换表、组件复用与缺口。沿相同任务走查预览和说明，标明哪些场景仅有设计、尚未实际验证。

### 按体验决定走查

以 requirements.md 中的任务和角色为主线，结合适用的团队设计规范、现有页面和用户原答。区分组件在仓库中的实际用法与规范要求。将每个 UX 编号关联到 FR、触发事件、组件、状态、结果及来源。跨页面共同约束要列出受影响页面，避免只在首屏落实。

有页面且本轮允许预览时，优先生成可离线打开的 mockups-preview.html。使用内联样式、示例数据和片段链接，通过唯一的区块标识与 :target 切换状态。默认显示入口，提供失败后重试、取消和返回路径。标出对应 UX 编号。禁止脚本、外部资源、真实提交和真实凭据。在 head 开头设置内容安全策略，例如：

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
```

核对链接目标存在，走查正常、空、拒绝和恢复路径。说明可打开的文件及最需要比较的状态。未实际打开时如实说明。纯接口工作用请求、成功响应和各类错误样例说明消费体验，省去页面预览。

界面交付时，在 interaction-spec.md 记录 UX 编号和预期状态，用 design-system-mapping.md 标明组件及规范来源。在 accessibility-checklist.md 按同一编号记录键盘顺序、对比度、错误播报等可测项及预期结果，交给构建测试。文案与视觉取舍留给用户判断。
