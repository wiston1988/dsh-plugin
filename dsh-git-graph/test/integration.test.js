/**
 * Integration smoke test: build a real git repository, boot the plugin's
 * `apply()` against a stub webServer, serve the registered `/git` and `/fs`
 * routes over a real HTTP server, and drive them end-to-end with fetch().
 *
 * Run with: node --test test/integration.test.js
 * Requires `git` on PATH (git >= 2.28 for `-b`).
 */
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile, mkdir, readFile, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apply } from "../lib/index.js";

const execFileAsync = promisify(execFile);

let repo;
let server;
let port;
let routes;

function captureRoutes() {
  const registrations = [];
  const ctx = {
    webServer: {
      register(route) {
        registrations.push(route);
        return () => {};
      },
    },
    effect(cb) {
      return cb();
    },
  };
  apply(ctx);
  return registrations;
}

function gitRun(cwd, args) {
  return execFileAsync("git", args, { cwd, encoding: "utf8" });
}

/**
 * 稳健清理临时目录：Windows 下 git / 文件句柄可能延迟释放，导致 rm 报 EBUSY；
 * 用线性退避重试，全部失败后放弃（残留临时目录不影响测试语义）。
 */
async function rmRetry(dir, attempts = 6) {
  if (!dir) return;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return;
    } catch {
      if (i === attempts - 1) return;
      await new Promise((resolve) => setTimeout(resolve, 150 * (i + 1)));
    }
  }
}

/** 在指定目录初始化一个带一次提交的仓库（git >= 2.28 的 `init -b`）。 */
async function initRepo(dir) {
  await mkdir(dir, { recursive: true });
  await gitRun(dir, ["init", "-q", "-b", "main"]);
  await gitRun(dir, ["config", "user.email", "test@example.com"]);
  await gitRun(dir, ["config", "user.name", "Test User"]);
  await writeFile(join(dir, "a.txt"), "hello\n");
  await gitRun(dir, ["add", "-A"]);
  await gitRun(dir, ["commit", "-q", "-m", "initial"]);
}

async function post(pathname, body) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

before(async () => {
  repo = await mkdtemp(join(tmpdir(), "dsh-git-graph-it-"));
  await gitRun(repo, ["init", "-q", "-b", "main"]);
  await gitRun(repo, ["config", "user.email", "test@example.com"]);
  await gitRun(repo, ["config", "user.name", "Test User"]);
  await writeFile(join(repo, "a.txt"), "hello\n");
  await gitRun(repo, ["add", "-A"]);
  await gitRun(repo, ["commit", "-q", "-m", "initial"]);

  routes = captureRoutes();
  assert.equal(routes.length, 3, "应注册插件 Git 路由、只读对比路由和兼容路由");

  server = http.createServer((req, res) => {
    const route = routes.find((r) => req.url === r.path);
    if (!route) {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: { code: "no-route", message: req.url } }));
      return;
    }
    // 模拟 DeepSeek Harness：鉴权成功后将调用方作为第三个参数传给路由。
    void Promise.resolve().then(() => route.handler(req, res, { id: "authenticated-test-peer" })).catch((error) => {
      console.error("[dsh-git-graph] 测试路由处理失败", { path: route.path }, error);
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: { code: "handler-failed", message: error.message } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // Windows 下句柄可能延迟释放导致 EBUSY：交由退避重试清理，不因清理失败判定测试失败
  await rmRetry(repo);
});

test("注册 Git 和文件对比路由，文件浏览路由保持关闭", async () => {
  assert.ok(routes.some((r) => r.path === "/git"));
  assert.ok(routes.some((r) => r.path === "/dsh-git-graph/git"));
  assert.ok(routes.some((r) => r.path === "/dsh-git-graph/compare"));
  assert.ok(!routes.some((r) => r.path === "/fs"), "git-only mode: /fs must not be registered");
});

test("宿主已注册 /git 时仍可使用插件的文件对比路由", () => {
  const exact = new Map();
  const ws = {
    register(route) {
      if (exact.has(route.path)) throw new Error(`webserver: duplicate exact route "${route.path}"`);
      exact.set(route.path, route);
      return () => exact.delete(route.path);
    },
  };
  // Simulate the desktop app's built-in git viewer already owning the routes.
  const builtin = { kind: "exact", path: "/git", handler: () => {} };
  ws.register(builtin);
  const ctx = { webServer: ws, effect(cb) { return cb(); } };
  assert.doesNotThrow(() => apply(ctx)); // must not crash the layer
  assert.equal(exact.size, 3);
  assert.equal(exact.get("/git"), builtin);
  assert.ok(exact.has("/dsh-git-graph/git"));
  assert.ok(exact.has("/dsh-git-graph/compare"));
});

test("插件 Git 路由提供提交图、提交文件、文件历史和逐行提交来源", async () => {
  const endpoint = "/dsh-git-graph/git";
  const [graph, files, history, blame] = await Promise.all([
    post(endpoint, { op: "graphLog", path: repo, n: 2 }),
    post(endpoint, { op: "showFiles", path: repo, hash: "HEAD" }),
    post(endpoint, { op: "fileLog", path: repo, file: "a.txt" }),
    post(endpoint, { op: "blame", path: repo, file: "a.txt" }),
  ]);
  for (const result of [graph, files, history, blame]) assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(graph.value.rows[0]?.hash);
  assert.equal(files.value.files[0]?.path, "a.txt");
  assert.ok(history.value.commits[0]?.hash);
  assert.equal(blame.value.lines[0]?.content, "hello");
});

test("宿主传入已认证调用方时，原 /git 路由仍可加载提交图和逐行来源", async () => {
  const [graph, blame] = await Promise.all([
    post("/git", { op: "graphLog", path: repo, n: 1 }),
    post("/git", { op: "blame", path: repo, file: "a.txt" }),
  ]);
  assert.equal(graph.ok, true, JSON.stringify(graph));
  assert.equal(graph.value.rows.length, 1);
  assert.equal(blame.ok, true, JSON.stringify(blame));
  assert.equal(blame.value.lines[0]?.content, "hello");
});

test("插件自己的路由能从非 Git 工作区发现子仓库，并在子仓库中读取状态", async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), "dsh-git-discovery-it-"));
  t.after(() => rmRetry(workspace));
  const nested = join(workspace, "project");
  await initRepo(nested);
  const scan = await post("/dsh-git-graph/compare", { op: "listRepos", path: workspace });
  assert.equal(scan.ok, true, JSON.stringify(scan));
  assert.equal(scan.value.rootIsRepo, false);
  assert.deepEqual(scan.value.repos.map((entry) => entry.path), [await realpath(nested)]);
  const status = await post("/dsh-git-graph/compare", { op: "status", path: scan.value.repos[0].path });
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal(status.value.branch, "main");

  const subdirectory = join(nested, "src");
  await mkdir(subdirectory);
  const parent = await post("/dsh-git-graph/compare", { op: "listRepos", path: subdirectory });
  assert.equal(parent.value.containingRepo, await realpath(nested));
});

test("文件对比保留上下文并区分暂存区、工作区和当前提交", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-git-compare-it-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  const file = "设置.ts";
  const lines = Array.from({ length: 40 }, (_, index) => "const value" + index + " = 1;");
  const write = () => writeFile(join(path, file), lines.join("\n") + "\n");
  await write();
  await gitRun(path, ["add", "--", file]);
  await gitRun(path, ["commit", "-qm", "添加 TypeScript 文件"]);
  lines[5] = "const staged = 2;";
  await write();
  await gitRun(path, ["add", "--", file]);
  lines[30] = "const unstaged = 3;";
  await write();

  const compare = (op, extra = {}) => post("/dsh-git-graph/compare", { op, path, file, fullContext: true, ...extra });
  const [staged, unstaged, whole, status] = await Promise.all([
    compare("diff", { staged: true }), compare("diff"), compare("compareFile"), compare("status"),
  ]);
  assert.deepEqual(status.value.staged.map((entry) => [entry.path, entry.status]), [[file, "M"]]);
  assert.deepEqual(status.value.unstaged.map((entry) => [entry.path, entry.status]), [[file, "M"]]);
  for (const comparison of [staged, unstaged, whole]) {
    assert.equal(comparison.ok, true, JSON.stringify(comparison));
    assert.match(comparison.value.text, /^ const value39 = 1;$/m);
  }
  assert.match(staged.value.text, /^\+const staged = 2;$/m);
  assert.doesNotMatch(staged.value.text, /^\+const unstaged = 3;$/m);
  assert.match(unstaged.value.text, /^\+const unstaged = 3;$/m);
  assert.doesNotMatch(unstaged.value.text, /^\+const staged = 2;$/m);
  assert.match(whole.value.text, /^\+const staged = 2;$/m);
  assert.match(whole.value.text, /^\+const unstaged = 3;$/m);

  await gitRun(path, ["rm", "-f", "--", file]);
  await write();
  const recreated = await compare("compareFile");
  assert.equal(recreated.ok, true, JSON.stringify(recreated));
  assert.match(recreated.value.text, /^\+const unstaged = 3;$/m);
  assert.doesNotMatch(recreated.value.text, /^deleted file mode/m);
});

test("对比路由区分未跟踪、相同内容与二进制，并拒绝写入操作", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-git-compare-types-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  const compare = (file) => post("/dsh-git-graph/compare", { op: "compareFile", path, file });
  await writeFile(join(path, "new.ts"), "export const count = 1;\n");
  await writeFile(join(path, "binary.bin"), Buffer.from([0, 128, 1]));
  const [added, same, binary, denied] = await Promise.all([
    compare("new.ts"),
    compare("a.txt"),
    compare("binary.bin"),
    post("/dsh-git-graph/compare", { op: "stage", path, files: ["new.ts"] }),
  ]);
  assert.match(added.value.text, /^\+export const count = 1;$/m);
  assert.equal(same.value.unchanged, "hello\n");
  assert.equal(binary.value.binary, true);
  assert.equal(denied.error.code, "bad-op");
});

test("历史比对共享基准、目标和文件路径，并支持删除前的逐行来源", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-git-history-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  const hash = async () => (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  const root = await hash();
  const commitAt = (date, subject) => execFileAsync("git", ["commit", "-qm", subject], {
    cwd: path, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
  });
  await gitRun(path, ["switch", "-qc", "feature"]);
  const renamed = "新 文件.txt";
  await gitRun(path, ["mv", "a.txt", renamed]);
  await commitAt("2040-01-01T00:00:00Z", "重命名文件");
  const feature = await hash();
  await gitRun(path, ["update-ref", "refs/remotes/origin/feature", feature]);
  await gitRun(path, ["switch", "-q", "main"]);
  await writeFile(join(path, "main.txt"), "main\n");
  await gitRun(path, ["add", "main.txt"]);
  await commitAt("2040-01-02T00:00:00Z", "增加主分支文件");
  const main = await hash();
  await gitRun(path, ["merge", "-q", "--no-ff", "feature", "-m", "合并分支"]);
  const merge = await hash();
  const compare = async (op, payload) => {
    const result = await post("/dsh-git-graph/compare", { op, path, ...payload });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.value;
  };
  const [initial, merged, forward, reverse, remote, local] = await Promise.all([
    compare("historyComparison", { hash: root }),
    compare("historyComparison", { hash: merge }),
    compare("historyComparison", { hash: feature, other: main }),
    compare("historyComparison", { hash: main, other: feature }),
    compare("historyComparison", { hash: root, branchRef: "refs/remotes/origin/feature" }),
    compare("historyComparison", { hash: root, branchRef: "refs/heads/main" }),
  ]);
  assert.equal(initial.base, null);
  assert.deepEqual(initial.files, [{ status: "A", path: "a.txt" }]);
  assert.equal(merged.base, main);
  assert.deepEqual(merged.files, [{ status: "R", original: "a.txt", path: renamed }]);
  assert.deepEqual(forward, reverse);
  assert.equal(forward.base, feature);
  assert.equal(forward.target, main);
  assert.equal(remote.base, feature);
  assert.equal(remote.target, root);
  assert.equal(local.base, merge);
  assert.equal(local.target, root);
  const [rootDiff, renameDiff, renameBlame, deletedBlame] = await Promise.all([
    compare("historyFileDiff", { base: null, target: root, file: "a.txt" }),
    compare("historyFileDiff", { base: main, target: merge, file: renamed, original: "a.txt" }),
    compare("blame", { version: "commit", base: main, target: merge, file: renamed }),
    compare("blame", { version: "commit", base: main, target: root, file: "main.txt" }),
  ]);
  assert.match(rootDiff.text, /^\+hello$/m);
  assert.match(renameDiff.text, /^rename from a\.txt$/m);
  assert.equal(renameBlame.lines[0].hash, root.slice(0, 8));
  assert.equal(deletedBlame.deleted, true);
  assert.equal(deletedBlame.lines[0].hash, main.slice(0, 8));
});

test("工作区比对以 HEAD 为基准，逐行来源跟随暂存区或工作区", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-git-worktree-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  const file = "a.txt";
  await writeFile(join(path, file), "hello\nstaged\n");
  await gitRun(path, ["add", "--", file]);
  await writeFile(join(path, file), "hello\nstaged\nunstaged\n");
  const compare = async (op, payload, name = file) => {
    const result = await post("/dsh-git-graph/compare", { op, path, file: name, ...payload });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.value;
  };
  const [stageDiff, workDiff, stageBlame, workBlame] = await Promise.all([
    compare("diff", { againstHead: true, staged: true }),
    compare("diff", { againstHead: true }),
    compare("blame", { version: "staged" }),
    compare("blame", { version: "worktree" }),
  ]);
  assert.match(stageDiff.text, /^\+staged$/m);
  assert.doesNotMatch(stageDiff.text, /^\+unstaged$/m);
  assert.match(workDiff.text, /^\+staged\n\+unstaged$/m);
  assert.deepEqual(stageBlame.lines.map((line) => line.content), ["hello", "staged"]);
  assert.deepEqual(workBlame.lines.map((line) => line.content), ["hello", "staged", "unstaged"]);
  assert.equal(stageBlame.lines[1].hash, "00000000");
  assert.equal(workBlame.lines[2].hash, "00000000");
  await writeFile(join(path, "new.txt"), "new\n");
  assert.equal((await compare("blame", { version: "worktree" }, "new.txt")).lines[0].hash, "00000000");
  await rm(join(path, file));
  const deleted = await compare("blame", { version: "worktree" });
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.lines[0].content, "hello");
});

test("/git status reports the working tree split", async () => {
  await writeFile(join(repo, "a.txt"), "hello world\n");
  await writeFile(join(repo, "b.txt"), "new\n");
  const res = await post("/git", { op: "status", path: repo });
  assert.equal(res.ok, true);
  assert.equal(res.value.branch, "main");
  assert.deepEqual(res.value.unstaged.map((f) => f.path), ["a.txt"]);
  assert.deepEqual(res.value.untracked.map((f) => f.path), ["b.txt"]);
});

test("/git stage + status flips a file to staged", async () => {
  const staged = await post("/git", { op: "stage", path: repo, files: ["a.txt"] });
  assert.equal(staged.ok, true);
  const status = await post("/git", { op: "status", path: repo });
  assert.deepEqual(status.value.staged.map((f) => f.path), ["a.txt"]);
});

test("/git commit of selected files records a commit and clears it", async () => {
  const commit = await post("/git", { op: "commit", path: repo, message: "edit a", files: ["a.txt"] });
  assert.equal(commit.ok, true, JSON.stringify(commit));
  const status = await post("/git", { op: "status", path: repo });
  assert.equal(status.value.staged.length, 0);
  assert.deepEqual(status.value.untracked.map((f) => f.path), ["b.txt"]);
});

test("/git keeps non-ASCII (Chinese) paths readable and stageable", async () => {
  const name = "中文 测试文档.md";
  const file = join(repo, name);
  await writeFile(file, "中文\n");
  try {
    const status = await post("/git", { op: "status", path: repo });
    assert.equal(status.ok, true, JSON.stringify(status));
    // Before the fix git returned the name C-quoted with octal escapes.
    assert.deepEqual(status.value.untracked.map((f) => f.path).sort(), [name, "b.txt"].sort());

    const staged = await post("/git", { op: "stage", path: repo, files: [name] });
    assert.equal(staged.ok, true, JSON.stringify(staged));

    const stagedOnly = await post("/git", { op: "staged", path: repo });
    assert.equal(stagedOnly.ok, true, JSON.stringify(stagedOnly));
    assert.deepEqual(stagedOnly.value.files.map((f) => f.path), [name]);

    const after = await post("/git", { op: "status", path: repo });
    assert.deepEqual(after.value.staged.map((f) => f.path), [name]);
  } finally {
    await gitRun(repo, ["reset", "-q"]);
    await rmRetry(file);
  }
});

test("/git log lists both commits", async () => {
  const res = await post("/git", { op: "log", path: repo, n: 10 });
  assert.equal(res.ok, true);
  assert.ok(res.value.commits.length >= 2);
  assert.equal(res.value.commits.at(-1).subject, "initial");
});

test("/git graphLog returns rows with parents for a commit graph", async () => {
  const res = await post("/git", { op: "graphLog", path: repo, n: 10 });
  assert.equal(res.ok, true);
  assert.ok(res.value.rows.length >= 2);
  assert.ok(res.value.rows.every((r) => r.hash && r.subject));
});

test("/git blame annotates a committed file", async () => {
  const res = await post("/git", { op: "blame", path: repo, file: "a.txt" });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(res.value.lines.length >= 1);
  assert.equal(res.value.lines[0].content, "hello world");
});

test("/git rejects unknown ops, bad JSON and non-POST", async () => {
  const badOp = await post("/git", { op: "nope", path: repo });
  assert.equal(badOp.ok, false);
  assert.equal(badOp.error.code, "bad-op");

  const badJson = await fetch(`http://127.0.0.1:${port}/git`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not-json",
  }).then((r) => r.json());
  assert.equal(badJson.error.code, "bad-json");

  const wrongMethod = await fetch(`http://127.0.0.1:${port}/git`).then((r) => r.json());
  assert.equal(wrongMethod.error.code, "method");
});

test("/fs is not served in git-only mode", async () => {
  const res = await post("/fs", { op: "tree", root: repo });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, "no-route");
});

test("/git tags reports the tag checked out, and switchTag detaches HEAD", async () => {
  await gitRun(repo, ["tag", "-a", "v0.0.1", "-m", "first tag"]);

  const onBranch = await post("/git", { op: "tags", path: repo });
  assert.equal(onBranch.ok, true, JSON.stringify(onBranch));
  assert.ok(onBranch.value.tags.some((t) => t.name === "v0.0.1"));
  // On a branch — even one sitting on a tagged commit — nothing is "checked out".
  assert.equal(onBranch.value.current, "");

  const switched = await post("/git", { op: "switchTag", path: repo, name: "v0.0.1" });
  assert.equal(switched.ok, true, JSON.stringify(switched));

  const detached = await post("/git", { op: "tags", path: repo });
  assert.equal(detached.value.current, "v0.0.1");
  const status = await post("/git", { op: "status", path: repo });
  assert.match(status.value.branch, /HEAD/, "switching to a tag leaves a detached HEAD");

  const back = await post("/git", { op: "switchBranch", path: repo, name: "main" });
  assert.equal(back.ok, true, JSON.stringify(back));
  const restored = await post("/git", { op: "tags", path: repo });
  assert.equal(restored.value.current, "");
});

test("/git switchTag surfaces a clean error for an unknown tag", async () => {
  const res = await post("/git", { op: "switchTag", path: repo, name: "v9.9.9-nope" });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, "git-error");
});

test("/git status flags the plugin's own source tree (self-hosting guard)", async () => {
  const other = await post("/git", { op: "status", path: repo });
  assert.equal(other.ok, true);
  assert.equal(other.value.self, false, "a temp repo is not the plugin tree");

  const selfRoot = fileURLToPath(new URL("..", import.meta.url));
  const self = await post("/git", { op: "status", path: selfRoot });
  assert.equal(self.ok, true, JSON.stringify(self));
  assert.equal(self.value.self, true, "the plugin's own checkout must be flagged");
});

test("/git graphLog omits stash nodes", async () => {
  const stashRepo = await mkdtemp(join(tmpdir(), "dsh-git-graph-stash-"));
  try {
    await gitRun(stashRepo, ["init", "-q", "-b", "main"]);
    await gitRun(stashRepo, ["config", "user.email", "test@example.com"]);
    await gitRun(stashRepo, ["config", "user.name", "Test User"]);
    await writeFile(join(stashRepo, "f.txt"), "one\n");
    await gitRun(stashRepo, ["add", "-A"]);
    await gitRun(stashRepo, ["commit", "-q", "-m", "base"]);
    await writeFile(join(stashRepo, "f.txt"), "two\n");
    await gitRun(stashRepo, ["stash", "push", "-q", "-m", "wip"]);

    const stashHash = (await gitRun(stashRepo, ["rev-parse", "refs/stash"])).stdout.trim();
    const res = await post("/git", { op: "graphLog", path: stashRepo, n: 50 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.ok(res.value.rows.some((r) => r.subject === "base"), "branch commits stay in the graph");
    assert.ok(
      !res.value.rows.some((r) => r.hash === stashHash),
      "the stash commit (refs/stash) must not appear in the graph",
    );
  } finally {
    await rm(stashRepo, { recursive: true, force: true });
  }
});

// ── listRepos 端到端：多仓发现 / worktree 归组 / 根三态 ─────────────────────

describe("listRepos 端到端（多仓 / worktree / bare / 根三态）", () => {
  let mroot;        // 扫描根本身不是仓库
  let outsideRoot;  // 根外 worktree 的宿主目录
  let emptyRoot;    // 空目录根
  let proj;         // 主仓
  let projWt;       // 同级 linked worktree

  before(async () => {
    mroot = await mkdtemp(join(tmpdir(), "dsh-git-graph-multi-"));
    outsideRoot = await mkdtemp(join(tmpdir(), "dsh-git-graph-out-"));
    emptyRoot = await mkdtemp(join(tmpdir(), "dsh-git-graph-empty-"));

    await initRepo(join(mroot, "plain"));
    await initRepo(join(mroot, "nested", "deep")); // 孙目录命中

    proj = join(mroot, "proj");
    await initRepo(proj);
    projWt = join(mroot, "proj-wt");
    await gitRun(proj, ["worktree", "add", "-q", "-b", "feat", projWt]);
    // 布局 B：worktree 位于主仓内部（扫描命中 proj 后不下探，靠 worktree list 通道发现）
    await gitRun(proj, ["worktree", "add", "-q", "-b", "inner", join(proj, "worktrees", "inner")]);
    // 手删残留：目录已不存在但 worktree 注册表仍列出（prunable），必须被存在性兜底剔除
    const goneWt = join(mroot, "gone-wt");
    await gitRun(proj, ["worktree", "add", "-q", "-b", "gone", goneWt]);
    await rmRetry(goneWt);
    // 根外 worktree：同组成员但位于扫描根之外，不得进入切换器
    await gitRun(proj, ["worktree", "add", "-q", "-b", "outside", join(outsideRoot, "outside-wt")]);

    // bare 主仓 + 其 linked worktree：bare 本体的 .git 形态不存在故不被扫描命中，
    // bare 组条目只应剩下 linked worktree
    const seed = join(outsideRoot, "seed");
    await initRepo(seed);
    const bareGit = join(mroot, "bare.git");
    await gitRun(outsideRoot, ["clone", "-q", "--bare", seed, bareGit]);
    await gitRun(bareGit, ["worktree", "add", "-q", "-b", "baremain", join(mroot, "bare-wt")]);
  });

  after(async () => {
    await rmRetry(mroot);
    await rmRetry(outsideRoot);
    await rmRetry(emptyRoot);
  });

  test("非仓库根：同级 worktree 归组、孙目录命中、手删残留与根外 worktree 被过滤", async () => {
    const res = await post("/git", { op: "listRepos", path: mroot, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.rootIsRepo, false);
    assert.equal(res.value.truncated, "");

    const rels = res.value.repos.map((r) => r.relPath);
    assert.deepEqual([...rels].sort(), ["bare-wt", "nested/deep", "plain", "proj", "proj-wt", "proj/worktrees/inner"]);
    assert.deepEqual(rels, [...rels].sort((a, b) => a.localeCompare(b)), "repos 必须按 relPath 排序");
    assert.equal(new Set(res.value.repos.map((r) => r.path)).size, res.value.repos.length, "归一化路径不得重复");

    const byRel = Object.fromEntries(res.value.repos.map((r) => [r.relPath, r]));
    assert.equal(byRel.proj.worktree.role, "main");
    assert.equal(byRel["proj-wt"].worktree.role, "linked");
    assert.equal(byRel["proj/worktrees/inner"].worktree.role, "linked");
    assert.equal(byRel.proj.group, byRel["proj-wt"].group, "同组 worktree 必须共用 group 键");
    assert.equal(byRel.proj.group, byRel["proj/worktrees/inner"].group);
    assert.equal(byRel.proj.branch, "main");
    assert.equal(byRel["proj-wt"].branch, "feat");
    assert.equal(byRel["proj/worktrees/inner"].branch, "inner");
    // bare 组：bare 主仓路径不入列，linked worktree 归为 linked
    assert.equal(byRel["bare-wt"].worktree.role, "linked");
    assert.equal(byRel["bare-wt"].branch, "baremain");
    assert.ok(!rels.some((r) => r.includes("bare.git")), "bare 主仓条目必须被过滤");
    // 手删残留：porcelain 仍列出（prunable），目录不存在必须剔除
    const porcelain = (await gitRun(proj, ["worktree", "list", "--porcelain"])).stdout;
    assert.match(porcelain, /gone-wt/, "夹具前提：手删残留仍留在 worktree 注册表中");
    assert.ok(!rels.includes("gone-wt"), "手删残留必须因目录不存在被剔除");
    assert.ok(!res.value.repos.some((r) => r.prunable), "失效条目不得进入响应");
    // 根外 worktree 不得进入切换器
    assert.ok(!res.value.repos.some((r) => r.path.includes("outside-wt")));
    // head 契约：8 位短哈希
    for (const item of res.value.repos) assert.equal(item.head.length, 8, `${item.relPath} 的 head 必须为 8 位`);
  });

  test("根为主仓：根条目 relPath='.' 且 role='main'，根外 worktree 不泄漏", async () => {
    const res = await post("/git", { op: "listRepos", path: proj, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.rootIsRepo, true);
    const rels = res.value.repos.map((r) => r.relPath);
    assert.equal(rels[0], ".", "根条目必须排最前");
    assert.ok(rels.includes("worktrees/inner"), "主仓内部的 worktree 必须归入根内列表");
    assert.ok(!rels.some((r) => r.startsWith("..")), "根外 worktree 不得泄漏");
    assert.ok(!rels.includes("proj-wt"));
    assert.equal(res.value.repos[0].worktree.role, "main");
    assert.equal(res.value.repos[0].branch, "main");
    assert.equal(res.value.repos[0].path, res.value.root);
    assert.equal(res.value.repos[0].relPath, ".");
  });

  test("根为 linked worktree（.git 文件态）：rootIsRepo=true，根条目 role 固定 main", async () => {
    const res = await post("/git", { op: "listRepos", path: projWt, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.rootIsRepo, true, "根下 .git 为文件也必须判定为仓库");
    assert.deepEqual(res.value.repos.map((r) => r.relPath), ["."]);
    assert.equal(res.value.repos[0].worktree.role, "main", "数据层约定：根条目 role 恒为 main");
    assert.equal(res.value.repos[0].branch, "feat");
    assert.equal(res.value.repos[0].head.length, 8);
  });

  test("空目录根：rootIsRepo=false 且 repos 为空（维持现状而非报错）", async () => {
    const res = await post("/git", { op: "listRepos", path: emptyRoot, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.rootIsRepo, false);
    assert.deepEqual(res.value.repos, []);
    assert.equal(res.value.truncated, "");
  });

  test("depth 语义：1 只扫子目录，非法值落缺省 2", async () => {
    const depth1 = await post("/git", { op: "listRepos", path: mroot, depth: 1 });
    assert.equal(depth1.ok, true);
    assert.ok(!depth1.value.repos.some((r) => r.relPath === "nested/deep"), "depth=1 不得发现孙目录仓库");
    assert.ok(depth1.value.repos.some((r) => r.relPath === "plain"));

    for (const depth of [0, -3, 1.5, "2", null]) {
      const res = await post("/git", { op: "listRepos", path: mroot, depth });
      assert.equal(res.ok, true, `depth=${String(depth)} 不得失败`);
      assert.ok(res.value.repos.some((r) => r.relPath === "nested/deep"), `depth=${String(depth)} 必须落缺省 2`);
    }
    const clamped = await post("/git", { op: "listRepos", path: mroot, depth: 99 });
    assert.equal(clamped.ok, true, "越界 depth 必须钳制到边界而非报错");
    assert.ok(clamped.value.repos.some((r) => r.relPath === "nested/deep"));
  });

  test("repos 截断：注入 maxRepos 小值 → 按 relPath 排序取前 N，truncated='repos'", async () => {
    const full = await post("/git", { op: "listRepos", path: mroot, depth: 2 });
    assert.equal(full.ok, true, JSON.stringify(full));
    const sorted = full.value.repos.map((r) => r.relPath).sort((a, b) => a.localeCompare(b));

    const res = await post("/git", { op: "listRepos", path: mroot, depth: 2, limits: { maxRepos: 2 } });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.repos.length, 2);
    assert.deepEqual(res.value.repos.map((r) => r.relPath), sorted.slice(0, 2), "截断必须先排序再取前 N");
    assert.equal(res.value.truncated, "repos");

    // 注入只能收紧：放大到超过默认上限不改变默认语义
    const widened = await post("/git", { op: "listRepos", path: mroot, depth: 2, limits: { maxRepos: 9999 } });
    assert.equal(widened.ok, true);
    assert.equal(widened.value.truncated, "");
  });

  test("超时：注入 timeoutMs=0 返回结构完整的部分结果与 truncated='timeout'", async () => {
    const res = await post("/git", { op: "listRepos", path: mroot, depth: 2, limits: { timeoutMs: 0 } });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.truncated, "timeout");
    assert.ok(Array.isArray(res.value.repos));
    assert.equal(typeof res.value.rootIsRepo, "boolean");
    assert.equal(typeof res.value.root, "string");
  });

  test("非法路径与缺失 path → invalid-path（不崩溃）", async () => {
    const missing = await post("/git", { op: "listRepos", path: join(mroot, "no-such-dir-xyz") });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, "invalid-path");

    const noPath = await post("/git", { op: "listRepos" });
    assert.equal(noPath.ok, false);
    assert.equal(noPath.error.code, "invalid-path");
  });

  test("入口 realpath 归一化：8.3 短名根展开为长名后仍匹配长名 porcelain 条目", async (t) => {
    const long = await realpath(mroot);
    const res = await post("/git", { op: "listRepos", path: mroot, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.root, long, "响应 root 必须是 realpath 归一化后的长名路径");
    if (mroot === long) {
      t.skip("本机临时目录已是长名形态，无法构造 8.3 短名场景");
      return;
    }
    // 短名根下 in-root 判定与 role 判定依赖 realpath：不归一化会全数失配
    assert.ok(res.value.repos.some((r) => r.relPath === "plain"));
    assert.equal(res.value.repos.find((r) => r.relPath === "proj").worktree.role, "main");
    assert.ok(res.value.repos.every((r) => !r.relPath.startsWith("..")));
  });
});

// ── listRepos 端到端：submodule 幽灵条目 ────────────────────────────────────

describe("listRepos 端到端（submodule 幽灵条目）", () => {
  let sroot;
  let superRepo;
  let subDir;

  before(async () => {
    sroot = await mkdtemp(join(tmpdir(), "dsh-git-graph-sub-"));
    await initRepo(join(sroot, "libsrc"));
    superRepo = join(sroot, "super");
    await initRepo(superRepo);
    // 本地路径 submodule 需显式放行 file 协议（git >= 2.38）
    await gitRun(superRepo, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", join(sroot, "libsrc"), "sub"]);
    await gitRun(superRepo, ["commit", "-q", "-m", "add submodule"]);
    subDir = join(superRepo, "sub");
  });

  after(async () => {
    await rmRetry(sroot);
  });

  test("主仓根：submodule 工作目录以 role='linked' 入列，gitdir 幽灵条目不出现", async () => {
    const res = await post("/git", { op: "listRepos", path: superRepo, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    const ghosts = res.value.repos.filter((r) => r.path.replace(/\\/g, "/").includes(".git/modules"));
    assert.deepEqual(ghosts, [], "不得出现 submodule 的 gitdir 幽灵条目");
    const sub = res.value.repos.find((r) => r.relPath === "sub");
    assert.ok(sub, "submodule 工作目录必须入列");
    assert.equal(sub.worktree.role, "linked", "无 porcelain 匹配的扫描命中按直取规则 role=linked");
    assert.equal(sub.head.length, 8, "直取路径 head 固定 8 位");
  });

  test("submodule 工作目录为根：幽灵条目被过滤，仅剩根条目", async () => {
    const res = await post("/git", { op: "listRepos", path: subDir, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.rootIsRepo, true, "submodule 的 .git 是文件态");
    assert.equal(res.value.repos.length, 1);
    assert.equal(res.value.repos[0].relPath, ".");
    assert.equal(res.value.repos[0].head.length, 8);
    assert.deepEqual(res.value.repos.filter((r) => r.path.replace(/\\/g, "/").includes(".git/modules")), []);
  });

  test("上层根：命中主仓后不下探，submodule 不重复发现且无幽灵路径", async () => {
    const res = await post("/git", { op: "listRepos", path: sroot, depth: 2 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.deepEqual(res.value.repos.map((r) => r.relPath), ["libsrc", "super"]);
    assert.deepEqual(res.value.repos.filter((r) => r.path.replace(/\\/g, "/").includes(".git/modules")), []);
  });
});

// ── listRepos 端到端：组合截断语义（多原因同时成立 / timeout 覆盖）──────────

describe("listRepos 端到端（组合截断语义）", () => {
  let croot; // 根本身即仓库，含 2 个子仓与若干非候选条目

  before(async () => {
    croot = await mkdtemp(join(tmpdir(), "dsh-git-graph-combo-"));
    await initRepo(croot);                      // 根探测通道产出根条目
    await initRepo(join(croot, "sub-a"));       // 子仓 1
    await initRepo(join(croot, "sub-b"));       // 子仓 2
    await writeFile(join(croot, "readme.md"), "x\n");
    await mkdir(join(croot, ".cache"), { recursive: true });
  });

  after(async () => {
    await rmRetry(croot);
  });

  test("多次触发截断：repos 与 dirs 同时成立 → 'repos+dirs'（repos 在前）", async () => {
    const full = await post("/git", { op: "listRepos", path: croot, depth: 2 });
    assert.equal(full.ok, true, JSON.stringify(full));
    assert.equal(full.value.rootIsRepo, true);
    const sorted = full.value.repos.map((r) => r.relPath).sort((a, b) => a.localeCompare(b));
    assert.deepEqual([...sorted].sort(), [".", "sub-a", "sub-b"], "夹具前提：根条目 + 两个子仓");

    // maxEntries=1 → 两个候选子目录必然触发 dirs；maxRepos=1 → 合并后的 3 条必然触发 repos
    const res = await post("/git", { op: "listRepos", path: croot, depth: 2, limits: { maxRepos: 1, maxEntries: 1 } });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.truncated, "repos+dirs", "两个原因必须同时成立并按 repos → dirs 顺序拼接");
    assert.deepEqual(res.value.repos.map((r) => r.relPath), sorted.slice(0, 1), "repos 截断取排序后的前 N 项");
    assert.equal(res.value.repos.length, 1);
  });

  test("超时覆盖其余原因：repos+dirs 同时成立时 truncated='timeout'（不出现 timeout+…）", async () => {
    const res = await post("/git", {
      op: "listRepos",
      path: croot,
      depth: 2,
      limits: { maxRepos: 1, maxEntries: 1, timeoutMs: 0 },
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.value.truncated, "timeout", "timeout 恒覆盖 repos / dirs 原因");
    assert.equal(res.value.rootIsRepo, true);
    assert.ok(Array.isArray(res.value.repos));
    assert.equal(typeof res.value.root, "string");
  });

  test("目录上限只被候选目录消耗：maxEntries=1 + 文件/点目录/符号链接 → 不触发 dirs", async () => {
    const limitRoot = await mkdtemp(join(tmpdir(), "dsh-git-graph-limit-"));
    try {
      await initRepo(join(limitRoot, "z-repo"));      // 唯一候选目录
      await writeFile(join(limitRoot, "a-file.txt"), "x\n");
      await mkdir(join(limitRoot, ".a-dotdir"), { recursive: true });
      try {
        // 符号链接（Windows 用免管理员的 junction）同样是非候选；创建失败时本用例退化为
        // 「普通文件 + 点目录」两种非候选，断言不变
        await symlink(join(limitRoot, "z-repo"), join(limitRoot, "a-link"), process.platform === "win32" ? "junction" : "dir");
      } catch { /* 无权限平台：忽略该非候选类型 */ }

      const res = await post("/git", { op: "listRepos", path: limitRoot, depth: 2, limits: { maxEntries: 1 } });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.value.truncated, "", "普通文件 / 点目录 / 符号链接不得消耗目录上限");
      assert.deepEqual(res.value.repos.map((r) => r.relPath), ["z-repo"]);
    } finally {
      await rmRetry(limitRoot);
    }
  });
});


test("变基到选中的提交，保留目标分支并线性重放当前分支", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-rebase-e2e-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  await gitRun(path, ["branch", "topic"]);
  await gitRun(path, ["branch", "side"]);
  async function commitFile(file, text) {
    await writeFile(join(path, file), text + "\n");
    await gitRun(path, ["add", file]);
    await gitRun(path, ["commit", "-qm", text]);
  }
  await commitFile("upstream.txt", "上游提交");
  const target = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await commitFile("later.txt", "目标之后的提交");
  const main = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["switch", "-q", "side"]);
  await commitFile("side.txt", "侧分支提交");
  const side = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["switch", "-q", "topic"]);
  await commitFile("topic.txt", "当前分支提交");
  await gitRun(path, ["merge", "--no-ff", "-qm", "原合并提交", "side"]);
  const before = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["config", "rebase.rebaseMerges", "true"]);
  await gitRun(path, ["config", "rebase.updateRefs", "true"]);
  const rebase = (head = before) => post("/dsh-git-graph/git", { path, op: "rebase", hash: target, branch: "topic", head });
  assert.equal((await rebase(target)).error?.code, "branch-changed");
  await writeFile(join(path, "a.txt"), "本地改动\n");
  assert.equal((await rebase()).error?.code, "dirty-worktree");
  await gitRun(path, ["add", "a.txt"]);
  assert.equal((await rebase()).error?.code, "dirty-worktree");
  await gitRun(path, ["restore", "--source=HEAD", "--staged", "--worktree", "a.txt"]);
  await gitRun(path, ["switch", "-q", "--detach"]);
  assert.equal((await rebase()).error?.code, "no-current-branch");
  await gitRun(path, ["switch", "-q", "topic"]);
  const response = await rebase(before.slice(0, 7));
  assert.equal(response.ok, true, JSON.stringify(response));
  assert.equal((await gitRun(path, ["branch", "--show-current"])).stdout.trim(), "topic");
  assert.equal((await gitRun(path, ["rev-parse", "HEAD~2"])).stdout.trim(), target);
  assert.equal((await gitRun(path, ["rev-list", "--merges", `${target}..HEAD`])).stdout, "");
  assert.equal((await gitRun(path, ["rev-parse", "main"])).stdout.trim(), main);
  assert.equal((await gitRun(path, ["rev-parse", "side"])).stdout.trim(), side);
  assert.deepEqual((await gitRun(path, ["ls-files"])).stdout.trim().split("\n"), ["a.txt", "side.txt", "topic.txt", "upstream.txt"]);
});

test("变基可以跨多次冲突继续、跳过或中止，并隔离过期请求", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-rebase-conflict-e2e-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  await writeFile(join(path, "b.txt"), "共同版本\n");
  await gitRun(path, ["add", "b.txt"]);
  await gitRun(path, ["commit", "-qm", "共同基准"]);
  await gitRun(path, ["switch", "-qc", "topic"]);
  await writeFile(join(path, "a.txt"), "第一条原提交\n");
  await gitRun(path, ["commit", "-qam", "第一条提交"]);
  const first = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await writeFile(join(path, "b.txt"), "第二条原提交\n");
  await gitRun(path, ["commit", "-qam", "第二条提交"]);
  const second = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await writeFile(join(path, "c.txt"), "第三条原提交\n");
  await gitRun(path, ["add", "c.txt"]);
  await gitRun(path, ["commit", "-qm", "第三条提交"]);
  const original = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["switch", "-q", "main"]);
  await writeFile(join(path, "a.txt"), "目标的第一处改动\n");
  await writeFile(join(path, "b.txt"), "目标的第二处改动\n");
  await gitRun(path, ["commit", "-qam", "目标提交"]);
  const target = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["switch", "-q", "topic"]);
  await writeFile(join(path, "local.txt"), "保留的未跟踪文件\n");
  const request = (op, rest = {}) => post("/dsh-git-graph/git", { path, op, ...rest });

  async function startAndResolveFirst() {
    const started = await request("rebase", { hash: target, branch: "topic" });
    assert.equal(started.error?.code, "rebase-conflict", JSON.stringify(started));
    const state = (await request("conflicts")).value;
    assert.equal(state.operation, "rebase");
    assert.equal(state.replaying, first);
    assert.deepEqual(state.files, ["a.txt"]);
    assert.equal((await request("continueRebase", { mergeId: state.mergeId })).ok, false);
    assert.equal((await request("finishMerge", { mergeId: state.mergeId })).ok, false);
    assert.equal((await request("cherryPick", { hash: first })).error?.code, "operation-in-progress");
    assert.equal((await request("commit", { message: "错误入口" })).error?.code, "rebase-in-progress");
    const detail = (await request("conflictDetail", { id: "a.txt" })).value;
    assert.equal(detail.blocks[0].ours, "目标的第一处改动\n");
    assert.equal(detail.blocks[0].theirs, "第一条原提交\n");
    const resolved = await request("resolveConflict", { id: "a.txt", revision: detail.revision, choice: "text", content: "第一处解决结果\n" });
    assert.equal(resolved.ok, true, JSON.stringify(resolved));
    const continued = await request("continueRebase", { mergeId: state.mergeId });
    assert.equal(continued.error?.code, "rebase-conflict", JSON.stringify(continued));
    const next = continued.error.mergeState;
    assert.equal(next.replaying, second);
    assert.deepEqual(next.files, ["b.txt"]);
    assert.notEqual(next.mergeId, state.mergeId);
    assert.equal((await request("abortRebase", { mergeId: state.mergeId })).ok, false);
    return next.mergeId;
  }

  const skipped = await request("skipRebase", { mergeId: await startAndResolveFirst() });
  assert.equal(skipped.ok, true, JSON.stringify(skipped));
  assert.equal(skipped.value.mergeState.active, false);
  assert.equal((await gitRun(path, ["branch", "--show-current"])).stdout.trim(), "topic");
  assert.deepEqual((await gitRun(path, ["log", "--format=%s", `${target}..HEAD`])).stdout.trim().split("\n"), ["第三条提交", "第一条提交"]);
  assert.equal(await readFile(join(path, "a.txt"), "utf8"), "第一处解决结果\n");
  assert.equal(await readFile(join(path, "b.txt"), "utf8"), "目标的第二处改动\n");

  await gitRun(path, ["reset", "--hard", original]);
  const aborted = await request("abortRebase", { mergeId: await startAndResolveFirst() });
  assert.equal(aborted.ok, true, JSON.stringify(aborted));
  assert.equal(aborted.value.mergeState.active, false);
  assert.equal((await gitRun(path, ["branch", "--show-current"])).stdout.trim(), "topic");
  assert.equal((await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim(), original);
  assert.equal(await readFile(join(path, "a.txt"), "utf8"), "第一条原提交\n");
  assert.equal(await readFile(join(path, "local.txt"), "utf8"), "保留的未跟踪文件\n");
});

test("Cherry-pick 仅移植选中的提交，并校验当前分支和工作区", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-cherry-pick-e2e-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  await gitRun(path, ["switch", "-qc", "topic"]);
  await writeFile(join(path, "previous.txt"), "源分支前一个提交\n");
  await gitRun(path, ["add", "previous.txt"]);
  await gitRun(path, ["commit", "-qm", "前一个提交"]);
  await writeFile(join(path, "selected.txt"), "选中提交的改动\n");
  await gitRun(path, ["add", "selected.txt"]);
  await gitRun(path, ["commit", "-qm", "选中的提交"]);
  const hash = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["switch", "-q", "main"]);
  const head = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  const pick = (branch = "main") => post("/dsh-git-graph/git", { path, op: "cherryPick", hash, branch });
  assert.equal((await pick("topic")).error?.code, "branch-changed");
  await writeFile(join(path, "a.txt"), "本地改动\n");
  assert.equal((await pick()).error?.code, "dirty-worktree");
  await gitRun(path, ["add", "a.txt"]);
  assert.equal((await pick()).error?.code, "dirty-worktree");
  await gitRun(path, ["restore", "--source=HEAD", "--staged", "--worktree", "a.txt"]);
  await gitRun(path, ["switch", "-q", "--detach"]);
  assert.equal((await pick()).error?.code, "no-current-branch");
  await gitRun(path, ["switch", "-q", "main"]);
  await writeFile(join(path, "selected.txt"), "同名未跟踪文件\n");
  assert.equal((await pick()).error?.code, "git-error");
  assert.equal(await readFile(join(path, "selected.txt"), "utf8"), "同名未跟踪文件\n");
  await rm(join(path, "selected.txt"));
  await writeFile(join(path, "local.txt"), "独立的未跟踪文件\n");
  const result = await pick();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal((await gitRun(path, ["rev-parse", "HEAD^"])).stdout.trim(), head);
  assert.equal((await gitRun(path, ["diff", "--name-only", "HEAD^", "HEAD"])).stdout.trim(), "selected.txt");
  assert.equal(await readFile(join(path, "local.txt"), "utf8"), "独立的未跟踪文件\n");
  await gitRun(path, ["merge", "--no-ff", "-qm", "合并提交", "topic"]);
  const mergeHash = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  const mergePick = await post("/dsh-git-graph/git", { path, op: "cherryPick", hash: mergeHash });
  assert.equal(mergePick.error?.code, "merge-commit");
});

test("Cherry-pick 冲突可以继续或中止，并与普通合并完成入口隔离", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-cherry-conflict-e2e-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  await gitRun(path, ["switch", "-qc", "topic"]);
  await writeFile(join(path, "a.txt"), "传入版本\n");
  await gitRun(path, ["commit", "-qam", "移植此提交"]);
  const hash = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  await gitRun(path, ["switch", "-q", "main"]);
  await writeFile(join(path, "a.txt"), "当前版本\n");
  await gitRun(path, ["commit", "-qam", "当前分支改动"]);
  await writeFile(join(path, "local.txt"), "保留的未跟踪文件\n");
  const head = (await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim();
  const request = (op, rest = {}) => post("/dsh-git-graph/git", { path, op, ...rest });
  const start = await request("cherryPick", { hash });
  assert.equal(start.error?.code, "cherry-pick-conflict", JSON.stringify(start));
  const { mergeId } = start.error.mergeState;
  assert.equal((await request("conflicts")).value?.operation, "cherry-pick");
  assert.equal((await request("cherryPick", { hash })).error?.code, "operation-in-progress");
  assert.equal((await request("commit", { message: "普通提交" })).error?.code, "cherry-pick-in-progress");
  assert.equal((await request("continueCherryPick", { mergeId })).ok, false);
  assert.equal((await request("finishMerge", { mergeId })).ok, false);
  assert.equal((await request("abortCherryPick", { mergeId: "过期" })).ok, false);

  const resolve = async () => {
    const detail = await request("conflictDetail", { id: "a.txt" });
    assert.equal(detail.value?.kind, "text", JSON.stringify(detail));
    const resolved = await request("resolveConflict", { id: "a.txt", revision: detail.value.revision, choice: "text", content: "解决后的版本\n" });
    assert.equal(resolved.ok, true, JSON.stringify(resolved));
    assert.deepEqual(resolved.value.files, []);
    return resolved.value.mergeId;
  };
  const resolved = await resolve();
  const aborted = await request("abortCherryPick", { mergeId: resolved });
  assert.equal(aborted.ok, true, JSON.stringify(aborted));
  assert.equal((await gitRun(path, ["rev-parse", "HEAD"])).stdout.trim(), head);
  assert.equal(await readFile(join(path, "a.txt"), "utf8"), "当前版本\n");
  assert.equal(await readFile(join(path, "local.txt"), "utf8"), "保留的未跟踪文件\n");

  assert.equal((await request("cherryPick", { hash })).error?.code, "cherry-pick-conflict");
  assert.equal((await request("abortCherryPick", { mergeId: resolved })).ok, false);
  const continued = await request("continueCherryPick", { mergeId: await resolve() });
  assert.equal(continued.ok, true, JSON.stringify(continued));
  assert.equal((await gitRun(path, ["rev-parse", "HEAD^"])).stdout.trim(), head);
  assert.equal((await gitRun(path, ["log", "-1", "--format=%s"])).stdout.trim(), "移植此提交");
  assert.equal(await readFile(join(path, "a.txt"), "utf8"), "解决后的版本\n");
  assert.equal((await request("conflicts")).value?.active, false);
});

test("合并冲突返回三方版本，分块解决后以独立操作提交合并", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-merge-e2e-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  const file = "合并\t测试.txt";
  const base = ["第一行", "冲突", "最后一行"].join("\n");
  await writeFile(join(path, file), base);
  await gitRun(path, ["add", "--", file]);
  await gitRun(path, ["commit", "-qm", "合并基准"]);
  await gitRun(path, ["branch", "topic"]);
  await writeFile(join(path, file), base.replace("第一行", "左侧第一行").replace("冲突", "左侧冲突"));
  await gitRun(path, ["commit", "-qam", "当前分支改动"]);
  await gitRun(path, ["switch", "-q", "topic"]);
  await writeFile(join(path, file), base.replace("冲突", "右侧冲突").replace("最后一行", "右侧最后一行"));
  await writeFile(join(path, "incoming.txt"), "随合并进入的文件\n");
  await gitRun(path, ["add", "-A"]);
  await gitRun(path, ["commit", "-qm", "传入分支改动"]);
  await gitRun(path, ["switch", "-q", "main"]);

  const request = (op, rest = {}) => post("/dsh-git-graph/git", { path, op, ...rest });
  const start = await request("merge", { name: "topic" });
  assert.equal(start.error?.code, "merge-conflict", JSON.stringify(start));
  assert.deepEqual(start.error.mergeState.files, [file]);
  const { mergeId } = start.error.mergeState;
  const guarded = await request("commit", { message: "错误的入口", files: ["incoming.txt"] });
  assert.equal(guarded.error?.code, "merge-in-progress");
  const tooEarly = await request("finishMerge", { mergeId });
  assert.equal(tooEarly.ok, false);

  const opened = await request("conflictDetail", { id: file });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const model = opened.value;
  assert.equal(model.kind, "text");
  assert.deepEqual(model.blocks.map(({ kind }) => kind), ["simple", "conflict", "simple"]);
  const content = model.blocks.map((block) => block.kind === "simple" ? block.auto
    : block.kind === "conflict" ? "手动合并\n" : block.base).join("");
  assert.equal(content, "左侧第一行\n手动合并\n右侧最后一行");

  const worktree = await readFile(join(path, file));
  await writeFile(join(path, file), "窗口之外的编辑\n");
  const stale = await request("resolveConflict", { id: file, revision: model.revision, choice: "text", content });
  assert.equal(stale.ok, false);
  assert.equal(await readFile(join(path, file), "utf8"), "窗口之外的编辑\n");
  await writeFile(join(path, file), worktree);
  const latest = (await request("conflictDetail", { id: file })).value;
  const applied = await request("resolveConflict", { id: file, revision: latest.revision, choice: "text", content });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.deepEqual(applied.value.files, []);
  assert.equal(applied.value.active, true);

  const finished = await request("finishMerge", { mergeId });
  assert.equal(finished.ok, true, JSON.stringify(finished));
  assert.equal((await gitRun(path, ["rev-list", "--parents", "-1", "HEAD"])).stdout.trim().split(" ").length, 3);
  assert.equal((await gitRun(path, ["show", "HEAD:" + file])).stdout, content);
  assert.equal((await gitRun(path, ["show", "HEAD:incoming.txt"])).stdout, "随合并进入的文件\n");
});

test("分叉拉取进入冲突窗口并支持保留删除侧", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dsh-pull-e2e-"));
  t.after(() => rmRetry(root));
  const remote = join(root, "remote");
  const path = join(root, "local");
  await initRepo(remote);
  await gitRun(root, ["clone", "-q", remote, path]);
  await gitRun(path, ["config", "user.email", "test@example.com"]);
  await gitRun(path, ["config", "user.name", "Test User"]);
  await gitRun(path, ["config", "pull.rebase", "true"]);
  await gitRun(path, ["config", "pull.ff", "only"]);
  const request = (op, rest = {}) => post("/dsh-git-graph/git", { path, op, ...rest });
  await gitRun(remote, ["commit", "--allow-empty", "-qm", "远程快进"]);
  const fastForward = await request("pull", { merge: true });
  assert.equal(fastForward.ok, true, JSON.stringify(fastForward));
  assert.equal((await gitRun(path, ["rev-parse", "HEAD"])).stdout, (await gitRun(remote, ["rev-parse", "HEAD"])).stdout);
  await gitRun(path, ["rm", "a.txt"]);
  await gitRun(path, ["commit", "-qm", "本地删除"]);
  await writeFile(join(remote, "a.txt"), "远程编辑\n");
  await gitRun(remote, ["commit", "-qam", "远程编辑"]);

  const start = await request("pull", { merge: true });
  assert.equal(start.error?.code, "merge-conflict", JSON.stringify(start));
  const [entry] = start.error.mergeState.entries;
  assert.equal(entry.kind, "modify/delete");
  assert.equal(entry.ours, "删除");
  assert.equal(entry.theirs, "修改");
  const opened = await request("conflictDetail", { id: entry.id });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const applied = await request("resolveConflict", { id: entry.id, revision: opened.value.revision, choice: "delete" });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.deepEqual(applied.value.files, []);
  const finished = await request("finishMerge", { mergeId: applied.value.mergeId });
  assert.equal(finished.ok, true, JSON.stringify(finished));
  assert.equal((await gitRun(path, ["ls-tree", "HEAD", "--", "a.txt"])).stdout, "");
});

test("重命名冲突分组，二进制与同名新增按各自的方式应用", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-merge-kinds-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  await writeFile(join(path, "asset.bin"), Buffer.from([0, 1]));
  await gitRun(path, ["add", "-A"]);
  await gitRun(path, ["commit", "-qm", "二进制基准"]);
  await gitRun(path, ["branch", "topic"]);
  await gitRun(path, ["mv", "a.txt", "local.txt"]);
  await writeFile(join(path, "asset.bin"), Buffer.from([0, 2]));
  await writeFile(join(path, "new.txt"), "本地新增\n");
  await writeFile(join(path, "collision"), "文件\n");
  if (process.platform !== "win32") await symlink("local.txt", join(path, "link"));
  await gitRun(path, ["add", "-A"]);
  await gitRun(path, ["commit", "-qm", "本地变更"]);
  await gitRun(path, ["switch", "-q", "topic"]);
  await gitRun(path, ["mv", "a.txt", "incoming.txt"]);
  await writeFile(join(path, "asset.bin"), Buffer.from([0, 3]));
  await writeFile(join(path, "new.txt"), "传入新增\n");
  await mkdir(join(path, "collision"));
  await writeFile(join(path, "collision", "entry"), "目录内容\n");
  if (process.platform !== "win32") await symlink("incoming.txt", join(path, "link"));
  await gitRun(path, ["add", "-A"]);
  await gitRun(path, ["commit", "-qm", "传入变更"]);
  await gitRun(path, ["switch", "-q", "main"]);
  const request = (op, rest = {}) => post("/dsh-git-graph/git", { path, op, ...rest });
  const start = await request("merge", { name: "topic" });
  assert.equal(start.error?.code, "merge-conflict", JSON.stringify(start));
  const entries = start.error.mergeState.entries;
  const rename = entries.find((entry) => entry.kind === "rename/rename");
  assert.deepEqual(rename.rows.map(({ path: file, ours, theirs }) => [file, ours, theirs]), [
    ["a.txt", "删除", "删除"], ["local.txt", "新增", "—"], ["incoming.txt", "—", "新增"],
  ]);
  const structural = entries.find((entry) => entry.kind === "path");
  assert.deepEqual([structural.original, structural.ours, structural.theirs], ["collision", "文件", "目录"]);

  async function resolveEntry(id, kind, choice, content) {
    const opened = await request("conflictDetail", { id });
    assert.equal(opened.value?.kind, kind, JSON.stringify(opened));
    const applied = await request("resolveConflict", { id, revision: opened.value.revision, choice, content });
    assert.equal(applied.ok, true, JSON.stringify(applied));
    return applied.value;
  }

  await resolveEntry(rename.id, "rename/rename", "theirs");
  assert.equal(await readFile(join(path, "local.txt"), "utf8"), "hello\n");
  assert.equal((await gitRun(path, ["ls-files", "--", "local.txt"])).stdout, "");
  await resolveEntry("asset.bin", "binary", "theirs");
  assert.deepEqual(await readFile(join(path, "asset.bin")), Buffer.from([0, 3]));
  const added = await request("conflictDetail", { id: "new.txt" });
  assert.equal(added.value.versions.base, undefined);
  assert.equal(added.value.blocks.length, 1);
  assert.equal(added.value.blocks[0].kind, "conflict");
  await resolveEntry("new.txt", "text", "text", "手写结果\n");
  if (process.platform !== "win32") {
    await resolveEntry("link", "symlink", "text", "new.txt");
    const indexed = await gitRun(path, ["ls-files", "-s", "--", "link"]);
    assert.match(indexed.stdout, /^120000 /);
    assert.equal((await gitRun(path, ["show", ":link"])).stdout, "new.txt");
  }
});

test("子模块冲突可以选取并暂存某一侧提交指针", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dsh-gitlink-merge-"));
  t.after(() => rmRetry(path));
  await initRepo(path);
  const rev = async (...args) => (await gitRun(path, args)).stdout.trim();
  const base = await rev("rev-parse", "HEAD");
  const tree = await rev("rev-parse", "HEAD^{tree}");
  const left = await rev("commit-tree", tree, "-p", base, "-m", "子模块左侧版本");
  const right = await rev("commit-tree", tree, "-p", base, "-m", "子模块右侧版本");
  const setPointer = (oid) => gitRun(path, ["update-index", "--add", "--cacheinfo", "160000," + oid + ",module"]);
  await setPointer(base);
  await gitRun(path, ["commit", "-qm", "子模块基准"]);
  await gitRun(path, ["branch", "topic"]);
  await setPointer(left);
  await gitRun(path, ["commit", "-qm", "本地子模块指针"]);
  await gitRun(path, ["switch", "-q", "topic"]);
  await setPointer(right);
  await gitRun(path, ["commit", "-qm", "传入子模块指针"]);
  await gitRun(path, ["switch", "-q", "main"]);

  const request = (op, rest = {}) => post("/dsh-git-graph/git", { path, op, ...rest });
  const start = await request("merge", { name: "topic" });
  assert.equal(start.error?.code, "merge-conflict", JSON.stringify(start));
  const detail = await request("conflictDetail", { id: "module" });
  assert.equal(detail.value?.kind, "submodule", JSON.stringify(detail));
  assert.equal(detail.value.versions.theirs.oid, right);
  const applied = await request("resolveConflict", { id: "module", revision: detail.value.revision, choice: "theirs" });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.deepEqual(applied.value.files, []);
  assert.equal(await rev("ls-files", "-s", "--", "module"), "160000 " + right + " 0\tmodule");
});
