set -euo pipefail

out=$(mktemp -d "$RUNNER_TEMP/pack.XXXXXXXX")
# 只提供默认身份，允许测试仓库用自己的作者信息覆盖。
export GIT_CONFIG_GLOBAL="$out/gitconfig"
git config --file "$GIT_CONFIG_GLOBAL" user.name github-actions
git config --file "$GIT_CONFIG_GLOBAL" user.email ci@dsh.invalid
case "$PLUGIN" in
  td-aidlc)
    npm run --prefix td-aidlc generate:tables
    git diff --exit-code -- td-aidlc/skills/td-aidlc/tables.md
    export DSH_TEST_HOST=npm
    npm ci --prefix scripts/td-aidlc-host --ignore-scripts --no-audit --no-fund
    ;;
  dsh-better-sidebar)
    npm install --prefix "$out/tools" --ignore-scripts --no-audit --no-fund \
      "$(node -p "require('./dsh-better-sidebar/package.json').packageManager")"
    export PATH="$out/tools/node_modules/.bin:$PATH"
    ;;
  dsh-git-graph) ;;
  *) echo "未知插件：$PLUGIN" >&2; exit 1 ;;
esac

cd "$PLUGIN"
if [[ "$PLUGIN" == dsh-better-sidebar ]]; then
  pnpm install --frozen-lockfile
  pnpm typecheck
  pnpm lint
  pnpm test
  pnpm build
  pnpm check:consumer-types
  # pnpm 打包时移除源码安装用的 prepare 脚本。
  pnpm pack --pack-destination "$out"
else
  npm test
  npm run test:native --if-present
  npm pack --ignore-scripts --pack-destination "$out"
fi

export PACKAGE_NAME=$(node -p "require('./package.json').name")
archive="$RUNNER_TEMP/$PLUGIN-$VERSION.tgz"
mv "$out"/*.tgz "$archive"
tar -xzf "$archive" -C "$out"
if [[ -d node_modules ]]; then ln -s "$PWD/node_modules" "$out/node_modules"; fi
cd "$out/package"
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
assert.equal(pkg.name, process.env.PACKAGE_NAME)
assert.equal(pkg.version, process.env.VERSION)
assert.equal(pkg.repository.directory, process.env.PLUGIN)
assert.equal(pkg.scripts?.prepare, undefined)
await import('./' + (pkg.main ?? 'index.js'))
JS
