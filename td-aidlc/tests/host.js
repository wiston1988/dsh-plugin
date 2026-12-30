import { fileURLToPath } from 'node:url'

// 本地默认联调相邻源码，发布工作流从锁定的公开包加载同版宿主。
export const publishedHost = process.env.DSH_TEST_HOST === 'npm'
export const installAnchor = fileURLToPath(new URL(publishedHost
  ? '../../scripts/td-aidlc-host/package.json'
  : '../../../deepseek-harness/apps/cli/package.json', import.meta.url))
