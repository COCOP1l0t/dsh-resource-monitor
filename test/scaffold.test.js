import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const text = (path) => readFile(new URL(path, root), 'utf8');
const manifest = JSON.parse(await text('package.json'));
const packageName = '@caminowang/dsh-resource-monitor';
const forbiddenContext = new Proxy(Object.create(null), {
  get(_target, key) {
    throw new Error(`Scaffold must not access context.${String(key)}`);
  },
  set() {
    throw new Error('Scaffold must not mutate its context');
  },
});

// These tests intentionally lock the no-op scaffold, not a future implementation.
test('manifest identifies the private, dependency-free bundle', () => {
  assert.equal(manifest.name, packageName);
  assert.equal(manifest.version, '0.1.0-dev.0');
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.license, 'UNLICENSED');
  assert.deepEqual(manifest.engines, { dsh: '0.2.2-rc.5' });
  assert.deepEqual(manifest.repository, {
    type: 'git',
    url: 'git+ssh://git@git.woa.com/caminowang/dsh-resource-monitor.git',
  });
  assert.equal(manifest.homepage, 'https://git.woa.com/caminowang/dsh-resource-monitor');
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    assert.equal(Object.keys(manifest[field] ?? {}).length, 0, field);
  }
  assert.deepEqual(manifest.scripts, {
    test: 'node --test',
    check: 'node --check index.js && node --check client.js && node --check test/scaffold.test.js',
  });
  assert.deepEqual(manifest.dsh, {
    bundle: { patch: './cordis.patch.yml' },
    client: { platform: 'web', immediately: true, inject: [] },
  });
});

test('exports and package file list cover every shipped resource', async () => {
  assert.deepEqual(manifest.exports, {
    '.': './index.js',
    './client': './client.js',
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
  });
  const expected = ['index.js', 'client.js', 'cordis.patch.yml', 'locale/*.json',
    'icon.svg', 'README.md', 'docs', 'test'];
  assert.deepEqual(manifest.files, expected);
  for (const path of ['package.json', 'index.js', 'client.js', 'cordis.patch.yml',
    'locale/en.json', 'locale/zh.json', 'icon.svg', 'README.md', 'docs/design.md',
    'test/scaffold.test.js', '.gitignore']) {
    assert.ok((await stat(new URL(path, root))).isFile(), path);
  }
});

test('patch inserts exactly one disabled entry', async () => {
  // Exact minimal YAML avoids a dependency and is not a general YAML parser.
  assert.equal(await text('cordis.patch.yml'), [
    '- insert:',
    '    - id: caminowang-resource-monitor',
    `      name: '${packageName}'`,
    '      disabled: true',
    '',
  ].join('\n'));
});

test('Host exposes only a no-op apply lifecycle', async () => {
  const host = await import(packageName);
  assert.deepEqual(Object.keys(host), ['apply']);
  assert.equal(typeof host.apply, 'function');
  assert.equal(host.apply(forbiddenContext, Object.freeze({})), undefined);
  assert.equal(host.apply(), undefined);
});

test('Client registers one lazy factory and activates without side effects', async () => {
  const definitions = [];
  const sandbox = Object.create(null);
  sandbox.window = Object.freeze({
    __ModuleLoader__: Object.freeze({ load: (definition) => definitions.push(definition) }),
  });
  // No DOM, fetch, timers, Node globals or application services are supplied.
  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });
  new vm.Script(await text('client.js'), { filename: 'client.js' })
    .runInContext(context, { timeout: 1000 });
  assert.equal(definitions.length, 1);
  const definition = definitions[0];
  assert.deepEqual(Object.keys(definition).sort(), ['factory', 'id']);
  assert.equal(definition.id, manifest.name);
  assert.equal(typeof definition.factory, 'function');
  sandbox.definition = definition;
  sandbox.context = forbiddenContext;
  sandbox.require = () => { throw new Error('Scaffold must not import a client dependency'); };
  const plugin = new vm.Script('definition.factory(require)')
    .runInContext(context, { timeout: 1000 });
  assert.deepEqual(Object.keys(plugin), ['apply']);
  assert.equal(typeof plugin.apply, 'function');
  sandbox.plugin = plugin;
  assert.equal(new vm.Script('plugin.apply(context)').runInContext(context, { timeout: 1000 }), undefined);
  assert.equal(new vm.Script('plugin.apply(context)').runInContext(context, { timeout: 1000 }), undefined);
  assert.equal(definitions.length, 1);
});

test('localized metadata accurately labels the scaffold', async () => {
  for (const locale of ['en', 'zh']) {
    const { meta } = JSON.parse(await text(`locale/${locale}.json`));
    assert.deepEqual(Object.keys(meta).sort(), ['description', 'title']);
    assert.match(meta.title, /scaffold|骨架/i);
    assert.match(meta.description, /not implemented|尚未实现/i);
    assert.match(meta.description, /disabled by default|默认禁用/i);
    assert.doesNotMatch(meta.description, /Not installed|尚未在 DSH 中安装验证/);
  }
});

test('icon is a small self-contained SVG source, not a rendered preview', async () => {
  const icon = await text('icon.svg');
  assert.ok(Buffer.byteLength(icon) < 256 * 1024);
  assert.match(icon, /^<svg\b/);
  assert.match(icon, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(icon, /width="36" height="36" viewBox="0 0 36 36"/);
  assert.match(icon, /<\/svg>\s*$/);
  assert.doesNotMatch(icon, /<(?:script|style|image|foreignObject|text|animate)\b|\bon\w+\s*=|\b(?:href|src)\s*=/i);
});
