import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { apply, createHandler } from '../src/index.mjs';

test('Host 路由随 effect 卸载，且只公开插件静态文件', async () => {
  let removed = false, route, cleanup;
  apply({ effect(fn) { cleanup = fn(); }, webServer: { register(value) { route = value; return () => { removed = true; }; } } });
  assert.equal(route.kind, 'prefix'); assert.equal(route.path, '/contract-stamp'); cleanup(); assert.ok(removed);
  const handler = createHandler(new URL('../lib/assets/', import.meta.url).pathname);
  const request = async (url, method = 'GET') => {
    const result = { headers: {}, setHeader(k,v) { this.headers[k] = v; }, writeHead(status, headers = {}) { this.status = status; Object.assign(this.headers, headers); return this; }, end(body) { this.body = body; } };
    await handler({ url, method }, result); return result;
  };
  assert.equal((await request('/contract-stamp/')).status, 200);
  assert.equal((await request('/contract-stamp/app.js', 'HEAD')).body, undefined);
  assert.equal((await request('/contract-stamp/', 'POST')).status, 405);
  for (const path of ['../package.json', '%2e%2e%2fpackage.json', 'cmaps/../../package.json', '%00', 'index.html/extra']) assert.equal((await request(`/contract-stamp/${path}`)).status, 404);
});

test('浏览器 bundle 注册独立 main key 与侧边栏 list id', async () => {
  let module, injections = [], registrations = [];
  runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load(row) { assert.equal(row.id, 'dsh-contract-stamp'); module = row.factory(() => ({ createElement() {} })); } } },
  });
  assert.deepEqual([...module.inject], ['slots']);
  module.apply({ slots: { inject(slot, fn) { injections.push(slot); fn(); }, register(row) { registrations.push(row); } } });
  assert.deepEqual(injections, ['main', 'sidebar.panellist']);
  assert.equal(registrations[0].key, 'contract-stamp');
  assert.equal(registrations[1].id, 'contract-stamp');
  assert.equal(registrations[1].label, '合同盖章');
});
