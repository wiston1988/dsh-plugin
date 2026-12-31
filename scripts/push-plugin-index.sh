set -euo pipefail

node scripts/release-plugin.mjs index
git diff --check
if git diff --quiet -- index.json; then exit 0; fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git commit -m "在插件索引收录 $TITLE $VERSION" -- index.json

# 多个插件可能同时写入索引。只在主分支前进时重放本次提交，不覆盖其他插件。
for attempt in 1 2 3 4 5; do
  git fetch origin main
  base=$(git rev-parse origin/main)
  git rebase "$base"
  test "$(node -p "require('./' + process.env.PLUGIN + '/package.json').version")" = "$VERSION"
  if git push origin HEAD:main; then exit 0; fi
  git fetch origin main
  if [ "$(git rev-parse origin/main)" = "$base" ]; then exit 1; fi
  sleep "$attempt"
done
exit 1
