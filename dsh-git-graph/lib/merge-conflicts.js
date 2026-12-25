import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rename, rm, symlink, writeFile, realpath } from "node:fs/promises";
import { dirname, extname, join, relative, isAbsolute, sep } from "node:path";

const TEXT_LIMIT = 250_000;
const IMAGE_LIMIT = 1_000_000;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const IMAGE_TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".avif": "image/avif",
};

function parseIndex(output) {
  const files = new Map();
  for (const entry of output.split("\0")) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const [mode, oid, stage] = entry.slice(0, tab).split(" ");
    const file = entry.slice(tab + 1);
    if (!files.has(file)) files.set(file, {});
    files.get(file)[stage] = { mode, oid };
  }
  return files;
}

function sideStatus(base, side) {
  if (!side) return base ? "删除" : "—";
  if (!base) return "新增";
  return base.mode === side.mode && base.oid === side.oid ? "未改动" : "修改";
}

function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function readHunks(patch, lines) {
  return [...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].flatMap((match) => {
    const count = Number(match[2] ?? 1);
    const length = Number(match[4] ?? 1);
    const start = Number(match[1]) - (count ? 1 : 0);
    const target = Number(match[3]) - (length ? 1 : 0);
    const replacement = lines.slice(target, target + length);
    // Git 把连续修改列在同一个补丁块中。等长替换可以逐行对齐，从中保留只被一侧修改的行。
    if (count === length && count > 1) {
      return replacement.map((line, offset) => ({ start: start + offset, end: start + offset + 1, lines: [line] }));
    }
    return [{ start, end: start + count, lines: replacement }];
  });
}

function applyHunks(base, start, end, changes) {
  const parts = [];
  for (const change of changes) {
    parts.push(base.slice(start, change.start).join(""), change.lines.join(""));
    start = change.end;
  }
  parts.push(base.slice(start, end).join(""));
  return parts.join("");
}

function textBlocks(base, ours, theirs, leftPatch, rightPatch) {
  if (base === null) return [{ kind: "conflict", base: "", ours, theirs }];
  const original = splitLines(base);
  const changes = [
    ...readHunks(leftPatch, splitLines(ours)).map((hunk) => ({ ...hunk, side: "ours" })),
    ...readHunks(rightPatch, splitLines(theirs)).map((hunk) => ({ ...hunk, side: "theirs" })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  const blocks = [];
  let cursor = 0;
  for (let index = 0; index < changes.length;) {
    const first = changes[index++];
    let { start, end } = first;
    const region = [first];
    while (index < changes.length) {
      const next = changes[index];
      if (next.start >= end && !(start === end && next.start === start && next.end === start)) break;
      region.push(next);
      end = Math.max(end, next.end);
      index++;
    }
    if (cursor < start) {
      const text = original.slice(cursor, start).join("");
      blocks.push({ kind: "context", base: text, ours: text, theirs: text });
    }
    const baseText = original.slice(start, end).join("");
    const left = applyHunks(original, start, end, region.filter((hunk) => hunk.side === "ours"));
    const right = applyHunks(original, start, end, region.filter((hunk) => hunk.side === "theirs"));
    const kind = left === right || left === baseText || right === baseText ? "simple" : "conflict";
    blocks.push({ kind, base: baseText, ours: left, theirs: right, auto: left === baseText ? right : left });
    cursor = end;
  }
  if (cursor < original.length) {
    const text = original.slice(cursor).join("");
    blocks.push({ kind: "context", base: text, ours: text, theirs: text });
  }
  return blocks;
}

function renamePairs(output) {
  const tokens = output.split("\0").filter(Boolean);
  const pairs = new Map();
  for (let index = 0; index < tokens.length;) {
    const status = tokens[index++];
    const from = tokens[index++];
    if (status.startsWith("R") || status.startsWith("C")) {
      const to = tokens[index++];
      if (status.startsWith("R")) pairs.set(from, to);
    }
  }
  return pairs;
}

function treeEntries(output) {
  const entries = new Map();
  for (const line of output.split("\0")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    const [, type] = line.slice(0, tab).split(" ");
    entries.set(line.slice(tab + 1), type);
  }
  return entries;
}

function pathWithin(root, path) {
  const rel = relative(root, path);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw new Error("冲突路径超出仓库");
}

function token(data) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export function createConflictOperations(git, resolveQuietly) {
  const locks = new Map();

  async function checked(root, args, opts = {}) {
    const result = await git(root, args, opts);
    if (result.code !== 0) throw new Error(result.stderr || result.stdout || "Git 冲突操作失败");
    return result.stdout;
  }

  async function repositoryRoot(path) {
    const result = await checked(path, ["rev-parse", "--show-toplevel"]);
    return realpath(result.replace(/\r?\n$/, ""));
  }

  async function operationState(path) {
    const gitDir = (await checked(path, ["rev-parse", "--absolute-git-dir"])).replace(/\r?\n$/, "");
    const files = new Set(await readdir(gitDir));
    if (files.has("rebase-merge")) return { kind: "rebase", marker: join(gitDir, "rebase-merge", "orig-head") };
    if (files.has("MERGE_HEAD")) return { kind: "merge" };
    if (["rebase-apply", "sequencer", "REVERT_HEAD"].some((name) => files.has(name))) return { kind: "other" };
    if (files.has("CHERRY_PICK_HEAD")) return { kind: "cherry-pick", marker: join(gitDir, "CHERRY_PICK_HEAD") };
    return { kind: files.has("BISECT_START") ? "other" : null };
  }

  async function locked(path, action) {
    const root = await repositoryRoot(path);
    const previous = locks.get(root) ?? Promise.resolve();
    const running = previous.catch((error) => {
      console.error("[dsh-git-graph] 上一次 Git 操作失败", error);
    }).then(() => action(root));
    locks.set(root, running);
    try {
      return await running;
    } finally {
      if (locks.get(root) === running) locks.delete(root);
    }
  }

  async function state(path) {
    const [{ kind, marker }, output] = await Promise.all([
      operationState(path),
      checked(path, ["ls-files", "--full-name", "-u", "-z"]),
    ]);
    const index = parseIndex(output);
    const rebase = kind === "rebase";
    const mergeHead = kind === "merge" || rebase ? await resolveQuietly(path, "MERGE_HEAD") : null;
    const incoming = mergeHead ?? (rebase ? await resolveQuietly(path, "REBASE_HEAD")
      : kind === "cherry-pick" ? await resolveQuietly(path, "CHERRY_PICK_HEAD") : null);
    if (!incoming && !rebase) return { active: false, operation: kind, files: [...index.keys()], entries: [] };
    const head = await resolveQuietly(path, "HEAD");
    // 同一提交可以中止后重试，旧窗口的请求不能作用到新操作。
    const info = marker ? await lstat(marker, { bigint: true }) : null;
    const mergeId = token([kind, head, incoming, info && [String(info.ino), String(info.ctimeNs)]]);
    if (!incoming) return { active: true, operation: kind, mergeId, files: [...index.keys()], entries: [] };
    const groups = new Map();
    const renames = [new Map(), new Map()];
    if (index.size > 0 && [...index.values()].some((stages) => !stages[2] || !stages[3])) {
      // 移植和线性变基使用重放提交的父版本作为三方基准。
      let base;
      if (!mergeHead) {
        base = await resolveQuietly(path, `${incoming}^`);
      } else {
        const common = await git(path, ["merge-base", head, incoming], { expectedExitCodes: [1] });
        if (common.code === 0) base = common.stdout.trim();
      }
      if (base) {
        const comparisons = await Promise.all([head, incoming].map((ref) =>
          checked(path, ["diff", "--name-status", "-z", "-M", base, ref, "--"])));
        comparisons.forEach((comparison, side) => { renames[side] = renamePairs(comparison); });
      }
    }
    for (const [original, ours] of renames[0]) {
      const theirs = renames[1].get(original);
      if (!theirs || ours === theirs || !index.get(ours)?.[2] || !index.get(theirs)?.[3]) continue;
      if (index.get(ours)?.[1] || index.get(ours)?.[3] || index.get(theirs)?.[1] || index.get(theirs)?.[2]) continue;
      if (index.get(original)?.[2] || index.get(original)?.[3]) continue;
      groups.set(original, { original, ours, theirs, paths: [original, ours, theirs] });
    }
    const groupedPaths = new Set([...groups.values()].flatMap((group) => group.paths));
    const entries = [...groups.values()].map((group) => ({
      id: group.original, path: group.original, kind: "rename/rename", group,
      rows: group.paths.map((file) => {
        const stages = index.get(file) ?? {};
        return {
          path: file,
          ours: file === group.original ? "删除" : sideStatus(stages[1], stages[2]),
          theirs: file === group.original ? "删除" : sideStatus(stages[1], stages[3]),
        };
      }),
    }));
    const renameSources = new Map(renames.flatMap((pairs) => [...pairs].map(([from, to]) => [to, from])));
    const structural = new Map();
    const candidates = [...index].filter(([file, stages]) => !groupedPaths.has(file) && (!stages[2] || !stages[3]));
    for (let offset = 0; offset < candidates.length; offset += 64) {
      const batch = candidates.slice(offset, offset + 64).map(([file]) => file);
      const candidatesByPath = batch.map((file) => [file, file.replace(/~[^/]+$/, "")]);
      const paths = [...new Set(candidatesByPath.flat())];
      const trees = await Promise.all([head, incoming].map(async (ref) =>
        treeEntries(await checked(path, ["--literal-pathspecs", "ls-tree", "-z", ref, "--", ...paths]))));
      for (const [file, original] of candidatesByPath) {
        for (const candidate of new Set([file, original])) {
          const [left, right] = trees.map((tree) => tree.get(candidate));
          if (left && right && (left === "tree") !== (right === "tree")) {
            structural.set(file, { original: candidate, ours: left === "tree" ? "目录" : "文件", theirs: right === "tree" ? "目录" : "文件" });
            break;
          }
        }
      }
    }
    for (const [file, stages] of index) {
      if (groupedPaths.has(file)) continue;
      if (structural.has(file)) {
        entries.push({ id: file, path: file, kind: "path", ...structural.get(file) });
        continue;
      }
      const original = renameSources.get(file);
      const missingSide = !stages[2] || !stages[3];
      const kind = !stages[2] && !stages[3] ? "path" : missingSide
        ? original ? "rename/delete" : stages[1] ? "modify/delete" : "path" : "file";
      entries.push({
        id: file, path: file, kind,
        original,
        ours: missingSide && original && !stages[2] ? "删除" : sideStatus(stages[1], stages[2]),
        theirs: missingSide && original && !stages[3] ? "删除" : sideStatus(stages[1], stages[3]),
      });
    }
    entries.sort((a, b) => a.path.localeCompare(b.path));
    return { active: true, operation: kind, mergeId, ...(rebase ? { replaying: incoming } : {}), files: [...index.keys()], entries, index };
  }

  function publicState(merge) {
    const { index, ...result } = merge;
    return result;
  }

  async function fileTarget(root, file) {
    if (!file || isAbsolute(file) || file.split("/").some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) {
      throw new Error("无效的冲突路径");
    }
    const target = join(root, file);
    pathWithin(root, target);
    let directory = dirname(target);
    while (directory !== root) {
      try {
        if (await realpath(directory) !== directory) throw new Error("冲突文件的父目录经过符号链接");
        break;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        directory = dirname(directory);
      }
    }
    return target;
  }

  async function worktreeVersion(root, file) {
    const target = await fileTarget(root, file);
    try {
      const info = await lstat(target, { bigint: true });
      return [String(info.ino), String(info.mode), String(info.size), String(info.mtimeNs), String(info.ctimeNs)];
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  function chooseEntry(merge, id) {
    const entry = merge.entries.find((candidate) => candidate.id === id);
    if (!entry) throw new Error("冲突列表已变化，请刷新后重试");
    return entry;
  }

  async function entryToken(root, merge, entry) {
    const paths = entry.group?.paths ?? [entry.path];
    const working = await Promise.all(paths.map((file) => worktreeVersion(root, file)));
    return token([merge.mergeId, paths.map((file) => merge.index.get(file)), working]);
  }

  async function blob(root, item) {
    if (!item || item.mode === "160000") return null;
    const size = Number(await checked(root, ["cat-file", "-s", item.oid]));
    if (size > IMAGE_LIMIT) return null;
    return checked(root, ["cat-file", "blob", item.oid], { encoding: "buffer" });
  }

  function asText(buffer) {
    if (!buffer || buffer.length > TEXT_LIMIT || buffer.includes(0)) return null;
    try {
      return utf8.decode(buffer);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return null;
    }
  }

  async function detail(root, merge, entry) {
    if (entry.kind === "path") return entry;
    const revision = await entryToken(root, merge, entry);
    if (entry.group) return { ...entry, revision };
    const { 1: base, 2: ours, 3: theirs } = merge.index.get(entry.path);
    const versions = { base, ours, theirs };
    const common = { ...entry, revision, versions };
    if (!ours || !theirs) return common;
    if (ours.mode === "160000" && theirs.mode === "160000") return { ...common, kind: "submodule" };
    if (ours.mode.slice(0, 3) !== theirs.mode.slice(0, 3)) return { ...common, kind: "type" };
    const [baseBytes, leftBytes, rightBytes, attrs] = await Promise.all([
      blob(root, base), blob(root, ours), blob(root, theirs),
      checked(root, ["check-attr", "-z", "merge", "diff", "--", entry.path]),
    ]);
    const [baseText, left, right] = [baseBytes, leftBytes, rightBytes].map(asText);
    const attr = attrs.split("\0");
    const binary = attr[2] === "unset" || attr[2] === "binary" || attr[5] === "unset";
    if (binary || left === null || right === null || (base && baseText === null)) {
      const mime = IMAGE_TYPES[extname(entry.path).toLowerCase()];
      const images = mime ? [leftBytes, rightBytes].map((bytes) => bytes ? `data:${mime};base64,${bytes.toString("base64")}` : null) : [];
      return { ...common, kind: "binary", images };
    }
    if (ours.mode === "120000") {
      return { ...common, kind: "symlink", blocks: [{ kind: "conflict", base: baseText ?? "", ours: left, theirs: right }] };
    }
    if (left === right && ours.mode !== theirs.mode) return { ...common, kind: "mode" };
    const patches = base ? await Promise.all([ours, theirs].map((item) =>
      checked(root, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--unified=0", "--inter-hunk-context=0", base.oid, item.oid, "--"]))) : [];
    const blocks = textBlocks(baseText, left, right, ...patches);
    if (blocks.length > 600) return { ...common, kind: "binary", images: [], tooManyChanges: true };
    return { ...common, kind: "text", blocks, modeChoice: ours.mode !== theirs.mode && (!base || (ours.mode !== base.mode && theirs.mode !== base.mode)) };
  }

  async function writeResult(root, file, content, mode) {
    const target = await fileTarget(root, file);
    await mkdir(dirname(target), { recursive: true });
    const directory = await mkdtemp(join(dirname(target), ".dsh-merge-"));
    const temporary = join(directory, "result");
    try {
      if (mode === "120000") {
        if (!content || content.includes("\0")) throw new Error("符号链接目标无效");
        await symlink(content, temporary);
      } else {
        await writeFile(temporary, content, { mode: mode === "100755" ? 0o755 : 0o644 });
      }
      await rename(temporary, target);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async function stageResolution(root, paths, selected, hashLength) {
    const removed = paths.map((file) => `0 ${"0".repeat(hashLength)}\t${file}\0`).join("");
    const addition = selected ? `${selected.mode} ${selected.oid}\t${selected.file}\0` : "";
    await checked(root, ["update-index", "-z", "--index-info"], { input: removed + addition });
    if (selected && selected.mode !== "160000") {
      // 直接写入的索引条目没有文件状态记录，刷新后 Git 才能安全中止移植。
      await checked(root, ["--literal-pathspecs", "add", "--refresh", "--", selected.file]);
    }
  }

  async function apply(root, payload) {
    const merge = await state(root);
    const entry = chooseEntry(merge, payload.id);
    if (entry.kind === "path") throw new Error("请在工作区处理此路径冲突，然后刷新列表");
    if (payload.revision !== await entryToken(root, merge, entry)) throw new Error("冲突文件或工作区已变化，请刷新后重试");
    const paths = (entry.group?.paths ?? [entry.path]).filter((file) => merge.index.has(file));
    const side = payload.choice === "ours" ? 2 : payload.choice === "theirs" ? 3 : 0;
    const chosenPath = entry.group ? entry.group[payload.choice] : entry.path;
    const stages = merge.index.get(chosenPath);
    const selected = side ? stages?.[side] : null;
    if (selected) {
      await fileTarget(root, chosenPath);
      if (selected.mode !== "160000") {
        await checked(root, ["--literal-pathspecs", "checkout-index", "--force", `--stage=${side}`, "--", chosenPath]);
      }
      await stageResolution(root, paths, { ...selected, file: chosenPath }, selected.oid.length);
    } else if (payload.choice === "delete" && !entry.group && (!stages[2] || !stages[3])) {
      await rm(await fileTarget(root, entry.path), { force: true });
      await stageResolution(root, paths, null, Object.values(stages)[0].oid.length);
    } else if (payload.choice === "text" && !entry.group && typeof payload.content === "string") {
      const model = await detail(root, merge, entry);
      if (model.kind !== "text" && model.kind !== "symlink") throw new Error("此冲突不支持文本编辑");
      if (Buffer.byteLength(payload.content) > TEXT_LIMIT * 2) throw new Error("合并结果超过文本大小限制");
      const { base, ours, theirs } = model.versions;
      const preferred = payload.mode === "theirs" || (ours.mode === base?.mode && payload.mode !== "ours") ? theirs : ours;
      const mode = preferred.mode;
      const args = mode === "120000" ? ["hash-object", "-w", "--stdin"]
        : ["hash-object", "-w", "--stdin", `--path=${entry.path}`];
      const oid = (await checked(root, args, { input: payload.content })).trim();
      const latest = await state(root);
      if (payload.revision !== await entryToken(root, latest, chooseEntry(latest, payload.id))) {
        throw new Error("冲突文件或工作区已变化，请刷新后重试");
      }
      await writeResult(root, entry.path, payload.content, mode);
      await stageResolution(root, paths, { mode, oid, file: entry.path }, oid.length);
    } else {
      throw new Error("请选择有效的冲突解决方式");
    }
    return publicState(await state(root));
  }

  async function complete(root, mergeId, kind, action = "continue") {
    const merge = await state(root);
    if (!merge.active || merge.operation !== kind || merge.mergeId !== mergeId) throw new Error("当前操作已变化，请刷新后重试");
    if (action === "continue" && merge.files.length) throw new Error("请先解决全部冲突");
    const args = kind === "merge" ? ["commit", "--no-edit"] : [kind, `--${action}`];
    if (kind === "rebase") {
      const result = await git(root, args, { timeoutMs: 120_000, env: { GIT_EDITOR: "true" } });
      return { result, mergeState: publicState(await state(root)) };
    }
    await checked(root, args, { env: { GIT_EDITOR: "true" } });
    return { active: false, files: [], entries: [] };
  }

  return {
    locked,
    async operation(path) { return (await operationState(path)).kind; },
    async state(path) { return publicState(await state(await repositoryRoot(path))); },
    async detail(path, id) {
      const root = await repositoryRoot(path);
      const merge = await state(root);
      return detail(root, merge, chooseEntry(merge, id));
    },
    apply(path, payload) { return locked(path, (root) => apply(root, payload)); },
    finish(path, mergeId, kind, action) { return locked(path, (root) => complete(root, mergeId, kind, action)); },
  };
}
