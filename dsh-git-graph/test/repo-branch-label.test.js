import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import vm from "node:vm";

const bundle = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const panel = bundle.match(/^    function GitView\(props\) \{[\s\S]+?^    \}/m)?.[0];
const localization = bundle.match(/^    const gitEnglish = \{[\s\S]+?(?=^    function SplitComparison\()/m)?.[0];

function mountGitView(gitCall, language = () => "zh") {
  assert.ok(panel);
  assert.ok(localization);
  const hooks = [];
  let index;
  let dirty;
  let effects;
  const useState = (initial) => {
    const slot = index++;
    const state = hooks[slot] ??= { value: initial };
    return [state.value, (update) => {
      const next = typeof update === "function" ? update(state.value) : update;
      if (!Object.is(state.value, next)) {
        state.value = next;
        dirty = true;
      }
    }];
  };
  const useEffect = (effect, deps) => {
    const slot = index++;
    const prior = hooks[slot];
    if (prior && deps.every((dep, offset) => Object.is(dep, prior.deps[offset]))) return;
    effects.push(() => {
      prior?.cleanup?.();
      hooks[slot] = { deps, cleanup: effect() };
    });
  };
  const useCallback = (fn, deps) => {
    const slot = index++;
    const prior = hooks[slot];
    if (prior && deps.every((dep, offset) => Object.is(dep, prior.deps[offset]))) return prior.fn;
    hooks[slot] = { fn, deps };
    return fn;
  };
  const element = (type, props) => ({ type, props });
  const GitView = vm.runInNewContext(localization + panel + "\nGitView", {
    gitCall, jsx: element, jsxs: element,
    react: {
      createContext: (value) => value,
      useContext: () => (...args) => translate(language(), ...args),
      useState, useEffect, useLayoutEffect: useEffect,
      useRef: (initial) => (hooks[index++] ??= { current: initial }),
      useId: () => "git-" + index++,
      useCallback,
      useReducer: (reducer, initial) => useState(initial),
    },
    document: { addEventListener() {}, removeEventListener() {} },
    collapsedChangesBySession: new Set(), gitOperationNames: {},
    resizeCommitMessage() {},
    GIT_GRAPH_ENDPOINT: "/dsh-git-graph/git",
    BranchIcon: Symbol(), Fragment: Symbol(), GitMessagePanel: Symbol(), GitSplitHandle: Symbol(),
    primitives: { Button: Symbol() },
  });
  const translate = vm.runInNewContext(localization + "\ntranslateGit", { react: { createContext: (value) => value } });
  return async () => {
    for (let pass = 0; pass < 20; pass++) {
      index = 0;
      dirty = false;
      effects = [];
      const tree = GitView({ sessionId: "session", useSessions: (select) =>
        select({ byId: { session: { cwd: "/workspace" } } }) });
      effects.forEach((effect) => effect());
      await setImmediate();
      if (!dirty) return tree;
    }
    assert.fail("Git 面板未稳定");
  };
}

function* elements(node, type) {
  if (Array.isArray(node)) {
    for (const child of node) yield* elements(child, type);
  } else if (node?.props) {
    if (node.type === type) yield node.props;
    yield* elements(node.props.children, type);
  }
}

test("切换子仓库分支后，仓库下拉列表只更新该仓库的分支名", async () => {
  const first = "/workspace/service";
  const second = "/workspace/web";
  let branch = "master";
  let currentTag = "";
  let scans = 0;
  let language = "zh";
  const render = mountGitView(async (op, { path, name }) => {
    switch (op) {
      case "listRepos":
        scans++;
        return { ok: true, value: { repos: [
          { path: first, name: "service", relPath: "service", branch: "master" },
          { path: second, name: "web", relPath: "web", branch: "master" },
        ] } };
      case "status":
        return { ok: true, value: { branch: path === second ? branch : "master", staged: [], unstaged: [], untracked: [] } };
      case "branches": return { ok: true, value: { branches: ["master", "abc"].map((name) => ({ name })) } };
      case "graphLog": return { ok: true, value: { rows: path === second && currentTag
        ? [{ hash: "1234567890", refs: "HEAD, tag: v1", parents: [] }]
        : [] } };
      case "conflicts": return { ok: true, value: { files: [], active: false } };
      case "tags": return { ok: true, value: { tags: [{ name: "v1" }], current: path === second ? currentTag : "" } };
      case "switchBranch":
        assert.equal(path, second);
        branch = name;
        return { ok: true };
      case "switchTag":
        assert.equal(path, second);
        branch = "HEAD (no branch)";
        currentTag = name;
        return { ok: true };
      default: assert.fail("未知 Git 操作 " + op);
    }
  }, () => language);
  let tree = await render();
  [...elements(tree, "select")][0].onChange({ target: { value: second } });
  tree = await render();
  [...elements(tree, "select")][1].onChange({ target: { value: "branch:abc" } });
  tree = await render();
  const [repoSelect, branchSelect] = elements(tree, "select");
  assert.equal(branchSelect.value, "branch:abc");
  assert.equal(repoSelect.value, second);
  assert.deepEqual([...elements(repoSelect.children, "option")].map((option) => option.children),
    ["service（master）", "web（abc）"]);

  repoSelect.onChange({ target: { value: first } });
  tree = await render();
  const [firstRepoSelect] = elements(tree, "select");
  assert.equal(firstRepoSelect.value, first);
  assert.deepEqual([...elements(firstRepoSelect.children, "option")].map((option) => option.children),
    ["service（master）", "web（abc）"]);

  firstRepoSelect.onChange({ target: { value: second } });
  tree = await render();
  [...elements(tree, "select")][1].onChange({ target: { value: "tag:v1" } });
  tree = await render();
  const [detachedRepoSelect] = elements(tree, "select");
  assert.deepEqual([...elements(detachedRepoSelect.children, "option")].map((option) => option.children),
    ["service（master）", "web（游离 12345678）"]);
  const textarea = [...elements(tree, "textarea")][0];
  textarea.onChange({ target: { value: "待提交草稿" }, currentTarget: { style: {}, scrollHeight: 20, offsetHeight: 20, clientHeight: 20 } });
  language = "en";
  tree = await render();
  const [englishRepoSelect] = elements(tree, "select");
  assert.deepEqual([...elements(englishRepoSelect.children, "option")].map((option) => option.children),
    ["service（master）", "web（Detached 12345678）"]);
  assert.equal([...elements(tree, "textarea")][0].value, "待提交草稿");
  assert.match([...elements(tree, "textarea")][0].placeholder, /^Commit message/);
  assert.equal(scans, 1);
});
