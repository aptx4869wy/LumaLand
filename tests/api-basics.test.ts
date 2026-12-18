import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../cloudfunctions/footprint/index';
import { FakeCloud } from './helpers/fake-cloud';
import { A, B, call, expectFail, loginAs } from './helpers/fixtures';

test('api: 使用 DYNAMIC_CURRENT_ENV 初始化', () => {
  const cloud = new FakeCloud();
  createHandler(cloud);
  assert.equal(cloud.initCalls.length, 1);
  assert.equal(cloud.initCalls[0].env, cloud.DYNAMIC_CURRENT_ENV);
});

test('api: 未知 action 与畸形 event 返回 INVALID', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const handler = createHandler(cloud);
  expectFail(await call(handler, 'nope'), 'INVALID');
  expectFail(await handler(undefined), 'INVALID');
  expectFail(await handler('string'), 'INVALID');
  expectFail(await handler({ action: 42 }), 'INVALID');
  expectFail(await handler({}), 'INVALID');
});

test('api: 缺少 OPENID 时需要身份的操作返回 UNAUTHORIZED', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, undefined);
  const handler = createHandler(cloud);
  expectFail(await call(handler, 'create', {}), 'UNAUTHORIZED');
  expectFail(await call(handler, 'list'), 'UNAUTHORIZED');
  expectFail(await call(handler, 'get', { _id: 'x' }), 'UNAUTHORIZED');
  expectFail(await call(handler, 'remove', { _id: 'x' }), 'UNAUTHORIZED');
  expectFail(await call(handler, 'update', { _id: 'x', data: {} }), 'UNAUTHORIZED');
  assert.equal(cloud.db.collections.size, 0, '鉴权失败不应触碰数据库');
});

test('api: 非法输入返回 INVALID 且不写入', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, B);
  const handler = createHandler(cloud);
  const res = expectFail(await call(handler, 'create', { name: '' }), 'INVALID');
  assert.equal(typeof res.message, 'string');
  assert.ok(res.message.length > 0);
  expectFail(await call(handler, 'update', { data: {} }), 'INVALID');
  expectFail(await call(handler, 'get', {}), 'INVALID');
  assert.equal(cloud.db.dump('footprints').length, 0);
});

test('api: 未预期异常返回 INTERNAL，不泄露内部信息并记录日志', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const handler = createHandler(cloud);
  cloud.db.failNext = new Error('secret internal stack trace');
  const res = expectFail(await call(handler, 'list'), 'INTERNAL');
  assert.equal(res.message, '服务暂时不可用，请稍后再试');
  assert.ok(!res.message.includes('secret'));
  const errors = cloud.logs.filter((l) => l.level === 'error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].payload.action, 'list');
  assert.ok(String(errors[0].payload.message).includes('secret'));
});
