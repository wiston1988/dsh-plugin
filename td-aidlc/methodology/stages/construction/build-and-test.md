---
{
  "id": "2.7",
  "name": "构建与测试",
  "gate": "测试结果验收",
  "mode": "inline",
  "lead": "quality",
  "support": [
    "devsecops"
  ],
  "reviewer": {
    "role": "quality",
    "artifact": "build-instructions.md",
    "type": "adversarial",
    "maxIterations": 2,
    "related": [
      "build-and-test-summary.md",
      "test-results.md",
      "cross-unit-traceability.md"
    ]
  },
  "knowledge": {
    "quality": {
      "minimal": [
        "strategy"
      ],
      "standard": [
        "regression"
      ],
      "comprehensive": [
        "reliability"
      ]
    },
    "devsecops": {
      "minimal": [
        "trust"
      ],
      "standard": [
        "threats"
      ],
      "comprehensive": [
        "pipeline"
      ]
    }
  },
  "questions": [
    "哪些命令在哪个环境运行过？",
    "无法验证的是哪个验收条件，发布前由谁补验？"
  ],
  "outputs": [
    "验证结果"
  ],
  "inputs": [
    "实施结果"
  ],
  "core": true,
  "artifacts": [
    {
      "name": "build-instructions.md",
      "headings": [
        "依赖与环境",
        "构建命令",
        "常见故障"
      ]
    },
    {
      "name": "build-and-test-summary.md",
      "headings": [
        "构建与测试结论",
        "目标验证矩阵",
        "剩余风险"
      ],
      "note": "目标验证矩阵逐条写来源、预期、实际、证据及通过、不满足、未验证结论。说明没测试到的需求及阻塞原因。"
    },
    {
      "name": "test-results.md",
      "headings": [
        "实际执行",
        "结果与证据",
        "失败与未验证"
      ],
      "note": "记录实际执行的命令、环境、结果和证据。失败记录异常栈、预期与实际结果、验证调用及对应症状。适用时对照修复前后的检查或性能基线。没有证据的适用测试写未验证，明确影响与补验方案。"
    },
    {
      "name": "cross-unit-traceability.md",
      "headings": [
        "需求与用例覆盖",
        "缺口与结论"
      ],
      "note": "汇总跨单元的 FR、NFR、UX 到代码和测试的证据，标出缺口，以及是否能进入发布准备。"
    },
    {
      "name": "integration-test-instructions.md",
      "optional": true,
      "headings": [
        "集成边界与数据",
        "外部依赖与替身",
        "执行命令",
        "真实系统补验"
      ],
      "note": "明确哪些检查用模拟系统、哪些要求真实下游，写准备环境、命令、测试数据和证据。真实联调只能在有实际运行证据时写通过。"
    },
    {
      "name": "performance-test-instructions.md",
      "optional": true,
      "headings": [
        "性能目标",
        "场景与基线",
        "执行命令"
      ]
    },
    {
      "name": "security-test-instructions.md",
      "optional": true,
      "headings": [
        "安全目标",
        "测试范围",
        "执行命令"
      ]
    },
    {
      "name": "contract-test-instructions.md",
      "optional": true,
      "headings": [
        "契约范围",
        "执行命令"
      ]
    },
    {
      "name": "e2e-test-instructions.md",
      "optional": true,
      "headings": [
        "环境与旅程",
        "执行命令"
      ]
    },
    {
      "name": "accessibility-test-instructions.md",
      "optional": true,
      "headings": [
        "无障碍目标",
        "执行命令"
      ]
    }
  ],
  "protocols": [
    "verification"
  ],
  "lightweight": {
    "name": "验证与交付",
    "rule": "运行验证，提交测试结论与发布资料，自动生成独立文档。",
    "protocol": "deliver"
  }
}
---

# 2.7 构建与测试

## 阶段要求

调用 run_verification 实际构建和运行已批准的测试。按当前路线的测试策略核对验收覆盖。记录真实命令、运行环境、结果及证据。无法联调就记录未验证、影响和补验要求。

## 适用条件

业务代码和适用用例已完成。

## 执行方法

多单元合入后按共享契约逐条核实调用方、配置和数据流，执行集成验证，记录跨单元需求覆盖及未验证的风险。

{{behaviorTests}} 按术语及有效 ADR 核对行为断言和回归边界。调用 run_verification 执行批准的构建、适用单元和集成命令，最后运行全量回归。对照每条验收查看当前版本的真实结果与调用编号。标准策略覆盖关键组件边界，缺陷修复聚焦原症状的回归。性能回归用与基线一致的负载和条件复测。按项目非功能目标补充适用的性能、安全、端到端或契约测试。 记录实际运行，区分失败与未验证。发现失败时先用已获批的最窄检查确认失败症状，再依据证据判断来自业务代码、测试、环境或暂未定位。业务代码需修复时引用当前版本实际失败的调用，说明诊断依据、修复方案和影响范围。 Host 根据验证记录计算测试结论。无法验证适用检查时在 test.followUp 说明发布前的补验安排，经真人接受风险后写入发布计划。提交失败诊断时在 test.failure 引用失败调用。

## 评审

{{behaviorTests}}逐项核实批准的入口、验收条件、断言与实际执行证据。命令成功不能代替行为覆盖。对照 FR、NFR、UX 与最终版本的运行证据，找出模拟环境代替真实浏览器、短时观测代替长期承诺、替身代替实际联调等情况。明确哪些结论需要用户对照原型确认。

## 缺陷诊断

按 preferredCall 先重跑最小回归，再重放原场景。test.diagnosis 写入 regression、cleanup 和 prevention。偶发问题填尝试次数 attempts 和失败次数 failures，性能问题沿用负载与指标并填写实测值 value。无合适回归测试边界时说明缺口及改进建议。核对调试标记和临时脚本已清理，不能用未验证的结果声称缺陷已解决。

## 分步手册

1. 从批准计划、单元回执与最终源码差异建立验证矩阵。列出缺陷复现、行为、类型、集成、契约及适用的专项检查。

2. 核实工具版本、工作目录、配置和隔离测试数据。按仓库真实入口编写可复现的构建说明，区分本地命令与外部流水线。

3. 先运行定向检查，再按批准计划执行全局验证。记录调用编号、退出状态、断言数量、跳过项和源码指纹，不能用前一版本的成功覆盖新变化。

4. 复核实际测试发现数量、断言命中和失败类别。区分环境、产品、测试本身与偶发失败，重试保留所有结果和负荷差异。

5. 多单元在合入后的整体上重验共享契约、数据流、迁移和权限。反查每个验收结果的证据，单元局部成功不能填补集成缺口。

6. 按宿主入口处理修复和回环，修复后重验失败项及受影响的检查。报告通过、失败、未执行和接受风险的区别。

7. 交接实际构建版本、验证结论和发布限制，附可复核证据。发布材料不能把未执行的环境演练写成成功。

### 核对最终版本和用户体验

从已批计划、实际差异和最终工作区开始。对照可用的需求、单元验收、契约、非功能目标、interaction-spec.md 和 accessibility-checklist.md。按当前交付形式记录结果。完整流程在 test-results.md 保留运行证据，在 cross-unit-traceability.md 将 FR、NFR、UX 关联到实现、用例和未覆盖项，在 build-and-test-summary.md 汇总目标验证矩阵。轻量交付沿用宿主生成方式，只在指定字段概括结果。

| 关注点 | 从何判断 | 容易误判的地方 |
| --- | --- | --- |
| 跨单元行为 | 同一标识贯穿入口、写入、事件消费和最终读取 | 两端各自通过替身测试仍未证明真实连通 |
| 非功能目标 | 同口径负载、窗口、阈值、实测值与证据 | 短时压测没有验证长期可用性，平均值不能替代尾延迟 |
| 交互与无障碍 | 按 UX 编号核对键盘、焦点、播报、窄屏和错误恢复 | DOM 模拟器无法证明真实浏览器布局和辅助技术表现 |

验收前明确说出只在模拟环境检查的用户旅程、未实测的 UX 决定和无障碍项。确有 mockups-preview.html 时给出路径，列出应与实际页面比较的状态，例如“请对照预览里的空列表和下载过期页，核对提示与返回入口”。视觉是否符合预期由用户判断。纯接口任务改为核对请求、失败形态与兼容样例。

失败时保留首次失败和复跑证据，区分实现、测试、环境和待定位问题。修复后检查原例、相邻分支与受影响的集成路径。未获授权的检查不执行，报告影响、补验环境和判定方法。最终结论沿用宿主记录。
