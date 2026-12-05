import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const text = path => readFile(new URL(path, root), 'utf8');
const manifest = JSON.parse(await text('package.json'));

test('package declares the complete public DSH monitor bundle', async () => {
  assert.equal(manifest.name, '@cocop1l0t/dsh-resource-monitor');
  // Not tied to a specific release: any valid semantic version passes.
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  // GitHub is the only distribution source: nothing may block publishing or reuse.
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.license, 'MIT');
  assert.ok(manifest.files.includes('LICENSE'));
  assert.ok((await stat(new URL('LICENSE', root))).isFile(), 'LICENSE');
  assert.match(manifest.repository.url, /^git\+https:\/\/github\.com\/COCOP1l0t\/dsh-resource-monitor\.git$/);
  assert.equal(manifest.homepage, 'https://github.com/COCOP1l0t/dsh-resource-monitor');
  assert.equal(manifest.type, 'module');
  // A range, not an exact pin: DSH refuses to load a bundle whose engines.dsh it does not satisfy.
  assert.match(manifest.engines.dsh, /^>=\S+ <\S+$/);
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.equal(manifest.exports['./client'], './client.js');
  assert.ok(manifest.files.includes('host'));
  for (const hook of ['install', 'preinstall', 'postinstall', 'prepare']) assert.equal(manifest.scripts[hook], undefined);
  for (const file of ['index.js', 'client.js', 'host/collector.js', 'host/capacity-worker.js', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'README.md']) {
    assert.ok((await stat(new URL(file, root))).isFile(), file);
  }
});

test('bundle adds only its own enabled monitor row', async () => {
  assert.equal(await text('cordis.patch.yml'), "- insert:\n    - id: cocop1l0t-resource-monitor\n      name: '@cocop1l0t/dsh-resource-monitor'\n");
});

test('display metadata describes actual monitor rather than scaffold', async () => {
  for (const language of ['en', 'zh']) {
    const { meta } = JSON.parse(await text(`locale/${language}.json`));
    assert.equal(typeof meta.title, 'string');
    assert.equal(typeof meta.description, 'string');
    assert.doesNotMatch(meta.title, /scaffold|骨架/i);
    assert.doesNotMatch(meta.description, /not implemented|尚未实现/i);
  }
});

test('original icon is self-contained and within resource limits', async () => {
  const icon = await text('icon.svg');
  assert.ok(Buffer.byteLength(icon) < 256 * 1024);
  assert.match(icon, /width="36" height="36" viewBox="0 0 36 36"/);
  assert.doesNotMatch(icon, /<(?:script|style|image|foreignObject|text|animate)\b|\bon\w+\s*=|\b(?:href|src)\s*=/i);
});
