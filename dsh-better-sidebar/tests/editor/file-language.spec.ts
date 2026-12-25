import { describe, expect, it } from 'vitest'
import { langOfPath, scanLine } from '../../src/client/diff/highlight.ts'
import { languageForPath } from '../../src/client/editor/lang.ts'
import { fileLanguageExtension, languageIconKind } from '../../src/shared/file-language.ts'

describe('文件语言', () => {
  it.each([
    [
'generate',
'#!/bin/bash\nif true; then',
'sh',
'shell',
],
    [
'generate',
'\uFEFF#!/usr/bin/env -S python3 -u\r\nprint(1)',
'py',
'python',
],
    [
'Dockerfile.dev',
'FROM alpine',
'dockerfile',
'docker',
],
    [
'Makefile',
'build: app',
'mk',
'makefile',
],
    [
'.env.local',
'PORT=8080',
'env',
'env',
],
    [
'.gitignore',
'# 本地文件',
'gitignore',
'git',
],
  ])('从 %s 识别语言并驱动编辑器、差异和图标', (path, content, extension, icon) => {
    expect(fileLanguageExtension(path, content)).toBe(extension)
    expect(languageForPath(path, content)).not.toBeNull()
    expect(langOfPath(path, content)).toBe(extension)
    expect(languageIconKind(extension)).toBe(icon)
  })

  it('优先使用已知后缀，只从真正的首行识别解释器', () => {
    expect(fileLanguageExtension('example.py', '#!/bin/bash')).toBe('py')
    expect(languageForPath('generate', '文字说明\n#!/bin/bash')).toBeNull()
    expect(langOfPath('generate', '#!/usr/bin/env not-bash')).toBeUndefined()
  })

  it('为同一个无后缀文件的两种版本选择相应的词法规则', () => {
    const before = langOfPath('generate', '#!/bin/bash')
    const after = langOfPath('generate', '#!/usr/bin/env python3')
    expect(scanLine('then', before).tokens[0]?.type).toBe('keyword')
    expect(scanLine('then', after).tokens[0]?.type).toBe('plain')
    expect(scanLine('def', after).tokens[0]?.type).toBe('keyword')
  })
})
