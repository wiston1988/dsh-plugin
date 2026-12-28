# dsh-git-graph

公开 npm 包为 `@wiston0311/dsh-git-graph`。从旧包迁移时，请先卸载 `dsh-git-graph`，再从 DSH 插件索引或「添加插件」安装新包。

`dsh-git-graph` 在 DeepSeek Harness 会话中提供 **Git** 页签，可查看提交图、比对文件、管理分支并解决冲突。Git 面板跟随当前会话工作目录，界面语言随 DSH 设置切换。

> **移动端适配**：Git 页签在手机（dsh-pocket 代理）上也可见，窄屏下自动**单列堆叠**（历史图 → 变更文件 →
> 差异）、压缩顶栏与字号、放大触控目标；桌面宽屏保持三栏布局。

---

## 相比上游版本的增强

本仓库在导入时的上游版本基础上，改进了差异查看、提交图操作和冲突处理。[上游 dsh-git-graph](https://github.com/enoughpower/dsh-git-graph)

### 双栏文件比对

「选中变更」用双栏并排展示文件，保留语法高亮，用蓝色标记修改、绿色标记新增、灰色标记删除。栏间连线标出对应的改动范围，可以跳转到上一处或下一处改动，也可以按需展开折叠的未改动行。支持查看工作区和暂存区的变更、比对任意两个历史提交，或将一个提交与分支最新提交比对。需要追溯某一行时，可以切换到「逐行提交来源」。

![双栏文件比对显示新增高亮、改动连线和未改动行的展开入口](./docs/screenshots/commit-comparison.png)

### 从提交图发起合并、变基和拣选

在提交图上右键单条提交，可以从该提交新建分支，也可以将所选提交合并到当前分支、将当前分支变基到所选提交（`rebase`），或只将所选提交拣选到当前分支（`cherry-pick`）。选中两条提交后，右键可直接比对。拉取时，分支可以快进就直接快进，已分叉时执行合并。

### 三栏解决冲突

合并、拉取触发的合并、变基或拣选提交发生冲突时，可以按文件进入冲突解决窗口。左栏显示当前版本，右栏显示传入版本，中栏可直接编辑合并结果。可以整文件或逐块接受任一侧，也可以用魔法棒应用两侧互不重叠的改动。点击「应用」保存并暂存结果，处理完全部冲突后即可完成合并，或继续变基、拣选。二进制文件、重命名以及删除与修改冲突也有对应的处理方式。[冲突解决操作说明](./docs/merge-conflict-resolution.md)

---

## 特性

### Git 操作（`/git`）
- **工作区状态**：`status` 返回分支信息 + 已暂存 / 未暂存 / 未跟踪三类文件，逐文件标注状态码（`XY`）。
- **分支管理**：列出本地/远程分支（`branches`）、切换（`switchBranch`）、新建（`newBranch`）、
  删除（`deleteBranch`）、重命名（`renameBranch`）、合并（`merge`，可选 `--no-ff`）。
- **分支 / 标签统一下拉**：顶栏一个下拉框用分组（`<optgroup>`）同时列出「本地分支 / 远程分支 / 标签」，
  选中分支走 `switchBranch`、选中标签走 `switchTag`（检出为 detached HEAD）。`tags` 会标注当前检出的标签，
  胶囊据此回显当前 ref（在标签上时显示标签名，而不是 `HEAD (no branch)`）。若面板指向的是**插件自身的仓库**，
  选标签会先弹确认（避免把正在运行的插件前端换成旧版本）；选分支不拦截，方便一键切回。
- **差异与提交**：`diff`（工作区 / 已暂存）、`stage` / `unstage` / `discard` / `remove`、
  `commit`（提交选中文件或全部）、`amend`。
- **冲突处理**：`conflicts` 列出待处理文件和正在进行的操作，`conflictDetail` 读取两侧内容，`resolveConflict` 保存并暂存处理结果。合并、变基和拣选均可从界面继续处理。[界面与冲突类型](docs/merge-conflict-resolution.md)
- **历史与溯源**：`log`（oneline 列表）、`graphLog`（带父提交的提交图）、`fileLog`（单文件历史）、
  `blame`（逐行溯源）、`show` / `showStat` / `showFiles` / `showFileDiff`（提交详情与单文件差异）、
  `catFile`（读指定 ref 或工作区文件内容）。
- **Cherry-pick**：在提交图上右键单条提交，选择「Cherry-pick 到当前分支」。多选、合并提交、已暂存或未暂存的改动、未检出本地分支以及进行中的 Git 操作都会使入口置灰。遇到冲突时可在冲突窗口逐文件处理，应用结果后继续，也可确认中止本次操作。
- **提交图右键**：选中单条提交后，可从此提交新建分支，或将该提交及其尚未合入的祖先合并到当前分支。
- **变基**：在提交图上右键单条提交，选择「将当前分支变基到此提交」并确认。变基会把当前分支的普通提交依次重放到目标提交上，可能改写本地历史。遇到冲突时可逐文件处理后继续，也可确认跳过当前提交或中止整次变基。
- **远程与标签**：`push` / `pull` / `fetch`（可 `prune`）、`remotes`、`tags`、`conflicts`。

> 大 diff 截断到 2 MiB，避免超大差异冻结传输与前端渲染。

---

## 界面截图

![Git 面板：分支栏 + 提交历史 + 变更文件 + 差异视图](./docs/screenshots/git-panel.png)

---

## 兼容性

| 项 | 要求 |
|---|---|
| dsh（宿主） | `>= 0.1.0-rc.5` |
| Node.js | `>= 20` |
| git | `>= 2.28`（`git init -b` 需要；分支/合并/日志等日常操作 2.x 均可） |
| 平台 | 宿主（Node）+ Web（浏览器） |

---

## 安装

在 DSH 的 **插件 → 发现** 添加本仓库的公开索引，搜索 **Git 提交图** 并安装。也可使用本地源码目录或插件发布包。[查看仓库安装指南](https://github.com/wiston1988/dsh-plugin#readme)

```sh
dsh plugin --profile web add /path/to/dsh-git-graph
```

---

## 使用

1. 装好插件并在会话内打开一个工作区（仓库目录）。
2. 点击右侧栏「开始」页的 **Git** 卡片，在右侧栏打开 Git Graph。新会话选好工作区即可使用，切换工作区时面板会跟随。点击会话顶部的 **Git** 页签可在主区打开 Git Graph。文件行先显示文件名，再用灰色显示仓库相对目录，悬停可查看完整路径。主区可拖宽文件列表以展开被截断的目录。
3. 单击历史提交可查看它相对第一父提交的变更文件，根提交与空版本比对。
4. 按住 `⌘`（macOS）或 `Ctrl`（Windows、Linux）可多选任意历史提交。选中两条后右击，使用「比对所选提交」，较早的提交固定在左侧。右击单条提交也可选择「与分支比对…」，所选分支的最新提交固定在左侧。
5. 历史比对自动打开第一个变更文件。选中工作区文件时，左侧为 `HEAD`，右侧为暂存区或工作区，取决于文件所在列表。「选中变更」的只读双栏各按实际行数排布，栏间连线标出增删改范围。文件查看区也提供「逐行提交来源」。
6. 面板绑定「当前会话工作目录」。
7. 点击历史区下方的箭头可同时收起文件列表和文件详情，给提交历史腾出空间。再次点击箭头可恢复原来的布局和选择，打开历史提交也会自动展开变更区。切换页签后回到同一会话的 Git 面板时会保留折叠状态，重新打开应用后默认展开。

---

## JSON API

所有请求都是 `POST`，`content-type: application/json`。通用响应：

```jsonc
// 成功
{ "ok": true, "value": { /* 结果 */ } }
// 失败
{ "ok": false, "error": { "code": "git-error", "message": "..." } }
```

### `/git` 操作

| op | 请求 | 说明 |
|---|---|---|
| `status` | `{ path }` | 分支 + staged / unstaged / untracked 文件；`self` 标记该目录是否为插件自身源码树 |
| `staged` | `{ path }` | 仅已暂存（index vs HEAD）文件 |
| `branches` | `{ path }` | 本地/远程分支（当前、track 信息、ahead/behind） |
| `switchBranch` | `{ path, name }` | 切换分支（远程名自动退化为本地短名） |
| `switchTag` | `{ path, name }` | 切换到标签（检出为 detached HEAD） |
| `newBranch` | `{ path, name, base?, switch? }` | 新建分支，`switch` 为真时切过去 |
| `deleteBranch` | `{ path, name, force? }` | 删除分支（`force` → `-D`） |
| `renameBranch` | `{ path, name, oldName? }` | 重命名当前/指定分支 |
| `merge` | `{ path, name, noFf? }` | 合并分支，冲突时在错误对象中返回 `conflicts: true` 和 `mergeState` |
| `diff` | `{ path, file?, staged?, againstHead? }` | 文件差异，可指定以 `HEAD` 为基准（截断到 2 MiB） |
| `stage` | `{ path, files[] }` | 暂存指定文件 |
| `unstage` | `{ path, files[] }` | 取消暂存 |
| `discard` | `{ path, files[] }` | 丢弃工作区改动 |
| `remove` | `{ path, files[] }` | 物理删除（含未跟踪） |
| `log` | `{ path, n? }` | 最近提交列表 |
| `graphLog` | `{ path, n? }` | 提交图（含父提交、作者、日期、refs） |
| `fileLog` | `{ path, file, n? }` | 单文件历史 |
| `blame` | `{ path, file, original?, version?, base?, target? }` | 默认查看工作区，可用 `version` 指定 `commit`、`staged` 或 `worktree` |
| `catFile` | `{ path, file, ref?, workingTree? }` | 读某 ref 或工作区文件内容 |
| `commit` | `{ path, message, files[]? }` | 提交选中文件（缺省提交全部） |
| `amend` | `{ path, message? }` | 追加到上一提交 |
| `show` | `{ path, hash }` | 提交补丁 |
| `showStat` | `{ path, hash }` | 提交元信息 + stat + 补丁 |
| `showFiles` | `{ path, hash }` | 提交变更的文件名 |
| `showFileDiff` | `{ path, hash, file }` | 提交内单文件差异 |
| `historyComparison` | `{ path, hash, other?, branchRef? }` | 返回历史比对的基准、目标和变更文件。分支参数使用完整引用 |
| `historyFileDiff` | `{ path, base, target, file, original? }` | 查看历史比对中的单个文件。`base` 为 `null` 时代表空版本 |
| `push` | `{ path, branch?, setUpstream? }` | 推送 |
| `pull` | `{ path, rebase?, merge? }` | 面板传入 `merge: true`，能快进时快进，分叉时执行合并。省略 `merge` 时沿用 `--ff-only` |
| `fetch` | `{ path, prune? }` | 抓取远端 |
| `remotes` | `{ path }` | 远端列表（fetch/push URL） |
| `tags` | `{ path }` | 标签列表；`current` 为当前检出的标签（仅 detached HEAD 时非空） |
| `conflicts` | `{ path }` | 未合并文件列表、待完成的 Git 操作和冲突分组 |
| `conflictDetail` | `{ path, id }` | 读取冲突版本、改动块和工作区校验标记 |
| `resolveConflict` | `{ path, id, revision, choice, content?, mode? }` | 保存并暂存当前冲突的处理结果 |
| `finishMerge` | `{ path, mergeId }` | 全部冲突解决后使用默认说明完成合并 |
| `rebase` | `{ path, hash, branch?, head? }` | 将当前分支线性变基到完整的目标哈希，可校验当前分支及其最新提交 |
| `continueRebase` / `skipRebase` / `abortRebase` | `{ path, mergeId }` | 继续、跳过正在重放的提交或中止整次变基 |

---

## 目录结构

```
dsh-git-graph/
├── package.json        # 插件清单：dsh.bundle + dsh.client + 发布元数据
├── cordis.patch.yml    # 宿主激活 row（id=git-graph）
├── lib/
│   ├── index.js        # 宿主半：/git 路由 + 纯函数导出（可测）
│   └── client.js       # 浏览器半：Git 页签 UI（预编译单文件 bundle）
├── test/
│   ├── parse.test.js       # 纯函数单测（porcelain / 分支头解析）
│   └── integration.test.js # 真实仓库 + HTTP 端到端烟测
├── .github/workflows/  # CI + npm 发布（provenance）
├── README.md           # 中文文档
├── README.en.md        # English docs
└── LICENSE             # MIT
```

---

## 开发

```sh
# 运行测试（node 内置 test runner，无需额外依赖）
npm test

# 单跑某文件
node --test test/parse.test.js
node --test test/integration.test.js
```

- `test/integration.test.js` 会真实 `git init` 一个临时仓库、启动 `apply()`、用 HTTP 驱动 `/git`
  做端到端冒烟，结束后清理临时目录。要求 `git` 在 `PATH` 中。
- `lib/client.js` 是预编译产物（esbuild 单文件 bundle），本仓库直接复用桌面版已编译 bundle，
  宿主/浏览器两半用同一包名在 dsh 客户端模块系统里注册
  （`window.__ModuleLoader__.load({ id: "dsh-git-graph", factory })`）。
- CI（`.github/workflows/`）：push/PR 跑测试（Node 20/22）；打 `v*` 标签自动 `npm publish --provenance`
  （需 `NPM_TOKEN` secret，标签版本号须与 package.json 一致）。

---

## 安全

- 每个 `/git` 操作都限定在请求的 `path` 目录内执行，不引入任意 shell（走 `execFile` 参数数组）。
- 请求体上限 1MiB、`git` 输出缓冲 64MiB、diff 截断 2MiB，避免超大内容拖垮进程。

---

## 许可证

[MIT](LICENSE)

更新说明见 [CHANGELOG.md](CHANGELOG.md)。
