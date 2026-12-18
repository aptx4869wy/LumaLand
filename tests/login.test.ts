import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../cloudfunctions/login/index';
import { FakeCloud } from './helpers/fake-cloud';
import { A, B, avatarFile, call, data, expectFail, loginAs, UserResult } from './helpers/fixtures';

test('login: 首次 session 创建用户，之后返回同一用户且 isNew=false', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);

  const first = data<UserResult>(await call(h, 'session'));
  assert.equal(first.isNew, true);
  assert.equal(first.user._id, A);
  assert.equal(typeof first.user.nickname, 'string');
  assert.ok(first.user.nickname.length > 0);
  assert.equal(first.user.avatarUrl, '');
  assert.equal(first.user.bio, '');
  assert.equal(cloud.db.dump('users').length, 1);

  const second = data<UserResult>(await call(h, 'session'));
  assert.equal(second.isNew, false);
  assert.deepEqual(second.user, first.user);
  assert.equal(cloud.db.dump('users').length, 1);

  loginAs(cloud, B);
  const other = data<UserResult>(await call(h, 'session'));
  assert.equal(other.isNew, true);
  assert.equal(other.user._id, B);
  assert.equal(cloud.db.dump('users').length, 2);
});

test('login: 并发首次登录只创建一份文档', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const results = await Promise.all([call(h, 'session'), call(h, 'session')]);
  assert.ok(results.every((r) => r.ok));
  assert.equal(cloud.db.dump('users').length, 1);
  assert.equal(results.filter((r) => r.ok && (r.data as UserResult).isNew === true).length, 1);
});

test('login: updateProfile 校验并保存昵称与简介', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const updated = data<UserResult>(await call(h, 'updateProfile', { nickname: '山海', avatarUrl: '', bio: '走到哪记到哪' }));
  assert.equal(updated.user.nickname, '山海');
  assert.equal(updated.user.bio, '走到哪记到哪');
  assert.equal(updated.user._id, A);
  assert.ok((await call(h, 'session')).ok);
  const stored = cloud.db.dump('users')[0];
  assert.equal(stored.nickname, '山海');
  assert.equal(stored.openid, undefined, '用户文档不额外保存 openid 字段');

  expectFail(await call(h, 'updateProfile', { nickname: '', avatarUrl: '', bio: '' }), 'INVALID');
  expectFail(await call(h, 'updateProfile', { nickname: 'x'.repeat(17), avatarUrl: '', bio: '' }), 'INVALID');
  expectFail(await call(h, 'updateProfile', { nickname: 'x', avatarUrl: 'https://evil/a.png', bio: '' }), 'INVALID');
  expectFail(await call(h, 'updateProfile', undefined), 'INVALID');
  assert.equal(cloud.db.dump('users')[0].nickname, '山海');
});

test('login: 头像必须是本人上传的文件', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  expectFail(await call(h, 'updateProfile', { nickname: '小明', avatarUrl: avatarFile(B, 1), bio: '' }), 'INVALID');
  expectFail(await call(h, 'updateProfile', { nickname: '小明', avatarUrl: `cloud://lumaland-test/footprints/${A}/1.jpg`, bio: '' }), 'INVALID');
  const ok = data<UserResult>(await call(h, 'updateProfile', { nickname: '小明', avatarUrl: avatarFile(A, 1), bio: '' }));
  assert.equal(ok.user.avatarUrl, avatarFile(A, 1));
});

test('login: 缺少 OPENID 返回 UNAUTHORIZED；未知 action 返回 INVALID', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, undefined);
  const h = createHandler(cloud);
  expectFail(await call(h, 'session'), 'UNAUTHORIZED');
  expectFail(await call(h, 'updateProfile', { nickname: 'x', avatarUrl: '', bio: '' }), 'UNAUTHORIZED');
  expectFail(await call(h, 'delete'), 'INVALID');
  assert.equal(cloud.db.collections.size, 0);
});
