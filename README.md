# DSH 插件仓库

本仓库集中维护 DeepSeek Harness（DSH）插件的源码和[插件索引](./index.json)。可以在 DSH 中通过索引发现并安装已收录的插件，也可以从本地源码目录或 GitHub 发布附件安装。各插件支持的 DSH 版本和使用说明见对应文档。

| 插件 | 用途 | 已收录到索引 |
| --- | --- | --- |
| [增强侧边栏](./dsh-better-sidebar/README_ZH.md)（`@wiston0311/dsh-better-sidebar`） | 在主会话区打开文件树、预览和编辑文件，自动同步磁盘变化，并在侧边栏查看改动、使用终端和管理任务。 | 是 |
| [Git 提交图](./dsh-git-graph/README.md)（`@wiston0311/dsh-git-graph`） | 在会话中查看提交图、双栏高亮比对文件，执行合并、变基和拣选，并用三栏编辑器解决冲突。 | 是 |
| [TD-DLC 工作流](./td-aidlc/README.md)（`td-aidlc`） | 在会话中运行研发流程，管理阶段、审批和交付产物。 | 是 |

在 DSH 的 **设置 → 通用设置** 切换语言时，插件界面和发现页简介会跟随切换。TD-DLC 的审批正文和研发产物沿用研发流程的语言。

## 方式一：在「发现」中添加索引源

1. 打开 DSH 的 **插件 → 发现**。如果看不到 **发现**，先在 **插件 → 已安装 → 实验性插件** 中启用 **自定义插件索引**。
2. 点击 **添加索引源**。如果已经添加过其他索引，打开工具栏左侧的索引菜单，选择 **管理索引源…**。
3. 在 **源地址** 中粘贴下方的公开索引地址，然后点击 **添加**。公开索引无需登录 GitHub。

   ```text
   https://raw.githubusercontent.com/wiston1988/dsh-plugin/main/index.json
   ```

4. 在索引菜单中切换到本仓库，选中插件，点击 **安装** 并确认。DSH 从公开 npm 源下载索引中指定版本的插件包。

已安装旧包 `dsh-git-graph` 或 `dsh-better-sidebar` 的用户，请在同一个 profile 卸载对应旧包，再安装带 `@wiston0311/` 前缀的包。迁移后可从该索引更新。

也可在「添加插件」中直接输入以下包名。

- `@wiston0311/dsh-git-graph`
- `@wiston0311/dsh-better-sidebar`
- `td-aidlc`

## 方式二：下载源码并添加目录

1. 在 [GitHub 仓库](https://github.com/wiston1988/dsh-plugin)点击 **Code → Download ZIP**，下载后解压。也可以用 Git 克隆源码。

   ```sh
   git clone https://github.com/wiston1988/dsh-plugin.git
   ```

2. 找到目标插件包含 `package.json` 的子目录。例如安装 Git 提交图时，使用 `/你的路径/dsh-plugin/dsh-git-graph`。安装增强侧边栏前，先在 `dsh-better-sidebar` 目录运行 `pnpm install` 和 `pnpm build`。
3. 打开 **插件 → 已安装 → 添加插件**，在 **插件包名** 输入框粘贴目标插件目录的绝对路径，然后点击 **安装**。

## 方式三：下载发布包并导入

1. 打开仓库的 [GitHub 发布页](https://github.com/wiston1988/dsh-plugin/releases)，在目标版本的 **Assets** 下下载插件打包生成的 `.tgz` 文件。GitHub 自动生成的 **Source code** 压缩包适用于方式二。如果该版本没有上传插件包，请使用索引或源码安装。
2. 打开 **插件 → 已安装 → 添加插件**，在 **插件包名** 输入框粘贴 `.tgz` 文件的绝对路径，例如 `/你的路径/dsh-git-graph-0.1.14.tgz`，然后点击 **安装**。发布包可以直接导入，无需解压。

使用源码目录或发布包时，路径必须能被运行 DSH 的机器读取。安装完成后，点击 **立即启用**，或在 **已安装** 中打开插件开关。
