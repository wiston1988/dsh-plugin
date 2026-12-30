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

## TD-DLC 自动发布

将 `td-aidlc/package.json` 的正式版本号提高并合入 `main` 即可触发[发布工作流](https://github.com/wiston1988/dsh-plugin/actions/workflows/release-td-aidlc.yml)。仅修改包配置且版本号不变时执行演练。其他插件沿用原有发布方式。

1. 工作流运行发布脚本测试、插件测试、原生和 PTC 冒烟测试，再打包并加载入口。测试宿主依赖固定在 `scripts/td-aidlc-host`。升级 DSH 时一并更新该目录的依赖和锁文件。
2. npm 信任本仓库的 `release-td-aidlc.yml` 和 `npm-td-aidlc` 环境。该环境只允许 `main` 分支。工作流通过 OIDC 获取短期发布凭据，无需保存 npm 令牌。
3. npm 发布后最多轮询 20 分钟，校验通过才创建版本标签、GitHub Release 和同一份安装包附件。工作流核对附件摘要后，以机器人身份将新版本写入主分支的 `index.json`，保留历史版本。

在 Actions 手动运行时默认只测试、打包和验证 OIDC 授权。也可在仓库根目录运行以下命令演练。

```sh
gh workflow run release-td-aidlc.yml --ref main -f publish=false
```

发布中断后，优先在原运行中重试失败的任务。若需从主分支重新发布尚未收录的版本，手动运行时勾选发布选项。已存在的 npm 版本必须与本次打包的 SHA-512 一致，已有标签必须指向本次提交。遇到冲突时先核查原始发布记录，工作流不会覆盖原包。

独立运行云端同款测试时，在仓库根目录执行以下命令。本地未设置 `DSH_TEST_HOST` 时仍使用相邻的 DSH 源码目录。

```sh
npm ci --prefix scripts/td-aidlc-host --ignore-scripts --registry=https://registry.npmjs.org/
DSH_TEST_HOST=npm npm test --prefix td-aidlc
DSH_TEST_HOST=npm npm run test:native --prefix td-aidlc
node --test scripts/*.test.mjs
```

## 发布后验证

在仓库根目录使用 Node.js 22 或更新版本和 pnpm。执行 `npm publish` 后先运行以下命令，只有退出码为 0 才继续发布 GitHub Release 和更新 `index.json`。

```sh
node scripts/verify-npm-release.mjs td-aidlc
```

第一个参数是插件目录，默认使用 `td-aidlc`。脚本从该目录的 `package.json` 读取包名和版本。可将本次发布的原始 `.tgz` 路径作为第二个参数，额外核对本地包。设置 `PNPM_BIN` 可指定 DSH 内置的 pnpm 可执行文件。

脚本等待 npm 公共源的目标版本、发布时间、完整性摘要和 `latest` 就绪，再请求不带查询参数的原始安装包地址。遇到缓存的 404 时按剩余缓存时间等待，轮询预算为 10 分钟。下载通过 SHA-512 校验后，脚本使用独立的临时目录和 pnpm 存储安装指定版本，禁用安装脚本，核对包名与版本后清理。成功时输出索引需要的 `publishTimestamp`。脚本不会发布版本、修改 DSH 配置或写入插件索引。

运行 `node --test scripts/verify-npm-release.test.mjs` 可离线验证请求顺序和失败处理。
