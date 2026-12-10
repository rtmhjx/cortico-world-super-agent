import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkSyntax } from '../src/runtime/verify.mjs';
import { makeWorkspace } from '../test-support/workspace.mjs';

test('checkSyntax validates .json/.js/.mjs/.cjs/.py/.sh, handles 2MiB cap, ENOENT/timeout/abort, and 4-slot semaphore', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wse-verify-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'cjs-pkg'), { recursive: true });
  await mkdir(join(root, 'py-dir'), { recursive: true });
  await writeFile(join(root, 'cjs-pkg', 'package.json'), '{"type":"commonjs"}\n', 'utf8');

  const valid = [
    ['ok.json', '{"a": 1, "b": [true, null]}\n'],
    ['ok.mjs', 'export const answer = 42;\n'],
    ['ok.cjs', 'module.exports = { answer: 42 };\n'],
    ['cjs-pkg/esm-ok.js', 'import { join } from "node:path";\nexport const p = join("a", "b");\n'],
    ['cjs-pkg/cjs-return.js', 'const doc = `\nimport x from "y";\nexport const z = 1;\n`;\nif (process.env.SKIP) return;\n'],
    ['py-dir/ok.py', 'def add(a, b):\n    return a + b\n'],
    ['ok.sh', '#!/usr/bin/env bash\nif [ -n "${HOME:-}" ]; then\n  echo ok\nfi\n'],
  ];
  for (const [rel, text] of valid) {
    const p = join(root, rel);
    await writeFile(p, text, 'utf8');
    assert.equal(await checkSyntax(p, text), null, `expected ${rel} to pass`);
  }
  assert.equal(existsSync(join(root, 'py-dir', '__pycache__')), false);

  const invalid = [
    ['bad.json', '{\n  "a": 1\n  "b": 2\n}\n', /^L3:3\s+/],
    ['bad.mjs', 'const a = 1;\nconst b = ;\n', /^L2:11\s+/],
    ['bad.cjs', 'const x = 1 2;\n', /^L1:13\s+/],
    ['cjs-pkg/esm-bad.js', 'import x from "node:fs";\nconst broken = ;\n', /^L2:16\s+/],
    ['py-dir/bad.py', 'def f():\n    x = (\n', /^L2:\d+\s+/],
    ['bad.sh', 'if true; then\n  echo hi\n', /^L3:1\s+/],
  ];
  for (const [rel, text, pat] of invalid) {
    const p = join(root, rel);
    await writeFile(p, text, 'utf8');
    const err = await checkSyntax(p, text);
    assert.equal(typeof err, 'string', `expected error for ${rel}`);
    assert.match(err, pat, `unexpected error for ${rel}: ${err}`);
    assert.doesNotMatch(err, /[\r\n]/);
    assert.ok(err.length <= 180);
  }

  // Non-standard .sh error strips absolute targetPath prefix
  const mockBash = join(root, 'mock-bash.sh');
  const targetSh = join(root, 'custom.sh');
  await writeFile(targetSh, 'echo ok\n', 'utf8');
  await writeFile(mockBash, '#!/bin/sh\necho "$2: unexpected token near EOF" >&2\nexit 2\n', 'utf8');
  await chmod(mockBash, 0o755);
  const shErr = await checkSyntax(targetSh, 'echo ok\n', undefined, { bins: { bash: mockBash } });
  assert.equal(shErr, 'unexpected token near EOF');
  assert.equal(shErr.includes(root), false);

  // Non-code & >2 MiB skip silently
  assert.equal(await checkSyntax(join(root, 'notes.md'), '# broken [[[\n'), null);
  assert.equal(await checkSyntax(join(root, 'huge.json'), '{"a":' + ' '.repeat(2 * 1024 * 1024 + 32) + '}'), null);

  // Missing interpreters, aborted signal, and short timeout return null safely
  assert.equal(await checkSyntax(join(root, 'py-dir', 'bad.py'), 'x = (\n', undefined, { bins: { python3: 'nonexistent-py-bin' } }), null);
  assert.equal(await checkSyntax(join(root, 'bad.sh'), 'if true; then\n', undefined, { bins: { bash: 'nonexistent-bash-bin' } }), null);
  assert.equal(await checkSyntax(join(root, 'bad.mjs'), 'const b = ;\n', undefined, { bins: { node: 'nonexistent-node-bin' } }), null);
  assert.equal(await checkSyntax(join(root, 'bad.mjs'), 'const b = ;\n', AbortSignal.abort()), null);
  assert.equal(await checkSyntax(join(root, 'bad.mjs'), 'const b = ;\n', undefined, { timeoutMs: 1 }), null);

  // Concurrency > 4 slots
  const batch = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      checkSyntax(join(root, i % 2 === 0 ? 'ok.mjs' : 'bad.mjs'), i % 2 === 0 ? 'export const v = 1;\n' : 'const b = ;\n'),
    ),
  );
  assert.deepEqual(batch.map(r => r === null), [true, false, true, false, true, false, true, false]);
});

test('checkSyntax covers .ts/.mts/.cts (stripTypeScriptTypes), .xml/.toml/.yaml/.yml (including multi-doc YAML and Python<=3.10 fallback)', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wse-verify-ext-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const valid = [
    ['ok.ts', 'enum Mode { Fast = 1 }\nexport function add(a: number, b: number): number { return a + b + Mode.Fast; }\n'],
    ['ok.mts', 'export type Box<T> = { value: T };\nexport const box: Box<string> = { value: "hi" };\n'],
    ['ok.cts', 'interface Pair { left: string; right: number }\nconst p: Pair = { left: "a", right: 1 };\nexport = p;\n'],
    ['ok.xml', '<?xml version="1.0"?><root><item id="1">ok</item></root>\n'],
    ['ok.toml', '[server]\nport = 8080\ntags = ["a", "b"]\n'],
    ['ok.yaml', 'name: demo\nitems:\n  - one\n  - two\n'],
    ['ok.yml', 'enabled: true\ncount: 3\n'],
    ['multi.yaml', '---\napiVersion: v1\nkind: ConfigMap\n---\napiVersion: v1\nkind: Secret\n'],
    ['multi.yml', '---\na: 1\n---\nb: 2\n'],
  ];
  for (const [rel, text] of valid) {
    const p = join(root, rel);
    await writeFile(p, text, 'utf8');
    assert.equal(await checkSyntax(p, text), null, `expected ${rel} to pass`);
  }

  const invalid = [
    ['bad.ts', 'export const x: number = ;\n', /^L1:\d+\s+/],
    ['bad.mts', 'export const y: string = ;\n', /^L1:\d+\s+/],
    ['bad.cts', 'const z: number = ;\nexport = z;\n', /^L1:\d+\s+/],
    ['bad.xml', '<root>\n  <item>unclosed\n</root>\n', /^L3:\d+\s+/],
    ['bad.toml', '[server]\nport = = 8080\n', /^L2:\d+\s+/],
    ['bad.yaml', 'name: [1, 2\nother: 3\n', /^L\d+:\d+\s+/],
    ['bad-multi.yaml', '---\napiVersion: v1\n---\nbad: [1, 2\nother: 3\n', /^L4:\d+\s+/],
  ];
  for (const [rel, text, pat] of invalid) {
    const p = join(root, rel);
    await writeFile(p, text, 'utf8');
    const err = await checkSyntax(p, text);
    assert.equal(typeof err, 'string', `expected error for ${rel}`);
    assert.match(err, pat, `unexpected error for ${rel}: ${err}`);
    assert.doesNotMatch(err, /[\r\n]/);
    assert.ok(err.length <= 180);
  }

  // Simulate Python <= 3.10 without tomllib or without PyYAML: skips silently without blocking
  const mockNoOptionalModPy = join(root, 'mock-py-old.sh');
  await writeFile(
    mockNoOptionalModPy,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} -e 'process.exit(0)'\n`,
    'utf8',
  );
  await chmod(mockNoOptionalModPy, 0o755);
  assert.equal(await checkSyntax(join(root, 'bad.toml'), 'a = [', undefined, { bins: { python3: mockNoOptionalModPy } }), null);

  // Also test missing tomllib via python3 -S/sys.modules block
  const noTomllibScript = join(root, 'py-no-tomllib.sh');
  await writeFile(
    noTomllibScript,
    `#!/bin/sh\nexec python3 -c "import sys; sys.modules['tomllib']=None; sys.modules['yaml']=None; exec(sys.argv[2])" "$@"\n`,
    'utf8',
  );
  await chmod(noTomllibScript, 0o755);
  assert.equal(await checkSyntax(join(root, 'bad.toml'), 'a = [', undefined, { bins: { python3: noTomllibScript } }), null);
  assert.equal(await checkSyntax(join(root, 'bad.yaml'), 'a: [', undefined, { bins: { python3: noTomllibScript } }), null);

  // Missing python3 skips xml/toml/yaml silently
  assert.equal(await checkSyntax(join(root, 'bad.xml'), '<root>', undefined, { bins: { python3: 'nonexistent-py-bin' } }), null);
  assert.equal(await checkSyntax(join(root, 'bad.toml'), 'a = [', undefined, { bins: { python3: 'nonexistent-py-bin' } }), null);
  assert.equal(await checkSyntax(join(root, 'bad.yaml'), 'a: [', undefined, { bins: { python3: 'nonexistent-py-bin' } }), null);
});

test('workspace_write and workspace_edit attach syntax only on errors, skip unchanged edits, and never block disk persistence', async t => {
  const { root, invoke } = await makeWorkspace(t, { permissions: ['read', 'write'] });

  // Valid write has NO syntax property
  const okWrite = await invoke('workspace_write', { path: 'good.json', text: '{"ok":true}\n' });
  assert.equal(okWrite.created, true);
  assert.equal(Object.hasOwn(okWrite, 'syntax'), false);

  // Invalid write succeeds on disk and returns syntax diagnostic
  const badTs = 'export const broken: number = ;\n';
  const badWrite = await invoke('workspace_write', { path: 'bad.ts', text: badTs });
  assert.equal(badWrite.created, true);
  assert.equal(await readFile(join(root, 'bad.ts'), 'utf8'), badTs);
  assert.match(badWrite.syntax, /^L1:\d+\s+/);

  // No-op edit (unchanged: true) skips syntax check even on invalid file
  const noopEdit = await invoke('workspace_edit', {
    path: 'bad.ts',
    version: badWrite.version,
    edits: [{ oldString: 'broken', newString: 'broken' }],
  });
  assert.equal(noopEdit.unchanged, true);
  assert.equal(Object.hasOwn(noopEdit, 'syntax'), false);

  // Fixing the syntax via workspace_edit drops the syntax property
  const fixedEdit = await invoke('workspace_edit', {
    path: 'bad.ts',
    version: noopEdit.version,
    edits: [{ oldString: 'export const broken: number = ;', newString: 'export const broken: number = 1;' }],
  });
  assert.equal(fixedEdit.replacements, 1);
  assert.equal(Object.hasOwn(fixedEdit, 'syntax'), false);
  assert.equal(await readFile(join(root, 'bad.ts'), 'utf8'), 'export const broken: number = 1;\n');

  // Breaking syntax via workspace_edit surfaces syntax property while persisting edit
  const brokenAgain = await invoke('workspace_edit', {
    path: 'bad.ts',
    version: fixedEdit.version,
    edits: [{ oldString: '= 1;', newString: '= ;' }],
  });
  assert.match(brokenAgain.syntax, /^L1:\d+\s+/);
  assert.equal(await readFile(join(root, 'bad.ts'), 'utf8'), badTs);
});
