import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const bundle = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

test("无后缀文件的各版本使用自己的语法和图标", () => {
  const scanner = bundle.match(/const BetterSidebarCompare = \(\(\) => \{[\s\S]+?\n    \}\)\(\);/u)?.[0];
  const resolver = bundle.match(/\/\/ 同步自 Better Sidebar 的 src\/shared\/file-language\.ts。\n[\s\S]+?(?=    function useSourceColors)/u)?.[0];
  assert.ok(scanner);
  assert.ok(resolver);
  const icon = () => null;
  const render = (component, props) => ({ component, props });
  const context = { TextEncoder, TextDecoder, primitives: { FileTypeIcon: icon, classifyFileType: () => "other" }, jsx: render };
  const { sidebarLanguage, sourceFileIcon, scanLine } = vm.runInNewContext(
    scanner + "\n" + resolver + "\n({ sidebarLanguage, sourceFileIcon, scanLine: BetterSidebarCompare.scanLine })",
    context,
  );
  const oldHead = "#!/bin/bash";
  const newHead = "#!/usr/bin/env -S python3 -u";
  assert.equal(scanLine("then", sidebarLanguage("generate", oldHead)).tokens[0].type, "keyword");
  assert.equal(scanLine("then", sidebarLanguage("generate", newHead)).tokens[0].type, "plain");
  assert.equal(scanLine("def", sidebarLanguage("generate", newHead)).tokens[0].type, "keyword");
  assert.equal(sourceFileIcon("generate", oldHead).props.kind, "shell");
  assert.equal(sourceFileIcon("generate", newHead).props.kind, "python");
  assert.equal(sidebarLanguage("generate", "if true; then"), undefined);
  context.primitives = {};
  assert.equal(sourceFileIcon("generate", oldHead), null);
});
