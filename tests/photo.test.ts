import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as createFootprint } from '../cloudfunctions/footprint/index';
import { createHandler as createPhoto } from '../cloudfunctions/photo/index';
import { FakeCloud } from './helpers/fake-cloud';
import { A, B, call, data, expectFail, footprintInput, fpFile, Item, loginAs } from './helpers/fixtures';

async function seed(cloud: FakeCloud, isPublic = false): Promise<string> {
  loginAs(cloud, A);
  const h = createFootprint(cloud);
  const created = data<Item>(await call(h, 'create', footprintInput({ isPublic, photos: [{ fileId: fpFile(A, 1) }, { fileId: fpFile(A, 2) }] })));
  return created.item._id;
}

test('photo: B 对 A 的私密足迹调用 resolve 得到 NOT_FOUND，且不请求临时链接', async () => {
  const cloud = new FakeCloud();
  const id = await seed(cloud);
  loginAs(cloud, B);
  const h = createPhoto(cloud);
  expectFail(await call(h, 'resolve', { footprintId: id }), 'NOT_FOUND');
  assert.deepEqual(cloud.tempUrlRequests, []);
});

test('photo: A 公开后 B 可以 resolve；取消公开后立即再次失败', async () => {
  const cloud = new FakeCloud();
  const id = await seed(cloud, true);
  loginAs(cloud, B);
  const hb = createPhoto(cloud);
  const urls = data<{ urls: Record<string, string> }>(await call(hb, 'resolve', { footprintId: id }));
  assert.deepEqual(Object.keys(urls.urls).sort(), [fpFile(A, 1), fpFile(A, 2)].sort());
  assert.ok(urls.urls[fpFile(A, 1)].startsWith('https://'));

  loginAs(cloud, A);
  data(await call(createFootprint(cloud), 'update', { _id: id, data: footprintInput({ isPublic: false, photos: [{ fileId: fpFile(A, 1) }, { fileId: fpFile(A, 2) }] }) }));
  loginAs(cloud, B);
  const before = cloud.tempUrlRequests.length;
  expectFail(await call(hb, 'resolve', { footprintId: id }), 'NOT_FOUND');
  assert.equal(cloud.tempUrlRequests.length, before);
});

test('photo: 本人始终可以 resolve；失败的单个文件被省略', async () => {
  const cloud = new FakeCloud();
  const id = await seed(cloud);
  cloud.tempUrlFailures.add(fpFile(A, 2));
  loginAs(cloud, A);
  const res = data<{ urls: Record<string, string> }>(await call(createPhoto(cloud), 'resolve', { footprintId: id }));
  assert.deepEqual(Object.keys(res.urls), [fpFile(A, 1)]);
  expectFail(await call(createPhoto(cloud), 'resolve', { footprintId: 'nope' }), 'NOT_FOUND');
  expectFail(await call(createPhoto(cloud), 'resolve', {}), 'INVALID');
});

test('photo: create / update 拒绝属于他人的照片 fileId', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, B);
  const h = createFootprint(cloud);
  for (const bad of [fpFile(A, 1), `cloud://lumaland-test/footprints/${A}/x.jpg`, 'cloud://other-env/footprints/openid-user-bbbb/1.jpg', 'cloud://lumaland-test/avatars/openid-user-bbbb/1.png', 'https://x/y.jpg']) {
    const res = expectFail(await call(h, 'create', footprintInput({ photos: [{ fileId: bad }] })), 'INVALID');
    assert.equal(res.message, '照片尚未上传完成', bad);
  }
  assert.equal(cloud.db.dump('footprints').length, 0);
  const own = data<Item>(await call(h, 'create', footprintInput({ photos: [{ fileId: fpFile(B, 1) }] })));
  expectFail(await call(h, 'update', { _id: own.item._id, data: footprintInput({ photos: [{ fileId: fpFile(A, 1) }] }) }), 'INVALID');
});

test('photo: prepareUpload 拒绝非法扩展名与类型，并返回含调用者 openid 的路径', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, B);
  const h = createPhoto(cloud);
  for (const ext of ['exe', 'php', 'jpg.exe', '', 42, null]) {
    expectFail(await call(h, 'prepareUpload', { kind: 'footprint', ext }), 'INVALID');
  }
  expectFail(await call(h, 'prepareUpload', { kind: 'avatar', ext: 'svg' }), 'INVALID');
  expectFail(await call(h, 'prepareUpload', { kind: 'video', ext: 'mp4' }), 'INVALID');

  const { ticket } = data<{ ticket: { fileId: string; cloudPath: string } }>(await call(h, 'prepareUpload', { kind: 'footprint', ext: 'JPG' }));
  assert.match(ticket.cloudPath, new RegExp(`^footprints/${B}/\\d+-[0-9a-f]{12}\\.jpg$`));
  assert.equal(ticket.fileId, `cloud://lumaland-test/${ticket.cloudPath}`);
  const avatar = data<{ ticket: { fileId: string; cloudPath: string } }>(await call(h, 'prepareUpload', { kind: 'avatar', ext: '.png' }));
  assert.match(avatar.ticket.cloudPath, new RegExp(`^avatars/${B}/\\d+-[0-9a-f]{12}\\.png$`));
});

test('photo: 缺少环境标识时 prepareUpload 返回 NOT_CONFIGURED', async () => {
  const cloud = new FakeCloud();
  cloud.state.openid = A;
  cloud.state.env = undefined;
  delete process.env.TCB_ENV;
  delete process.env.SCF_NAMESPACE;
  expectFail(await call(createPhoto(cloud), 'prepareUpload', { kind: 'footprint', ext: 'jpg' }), 'NOT_CONFIGURED');
});

test('photo: resolveAvatar 对云存储头像返回临时链接，否则返回空字符串', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, B);
  const photo = createPhoto(cloud);
  assert.deepEqual(data(await call(photo, 'resolveAvatar', { ownerId: A })), { url: '' });
  cloud.db.collection('users').add({ data: { _id: A, nickname: 'A', avatarUrl: `cloud://lumaland-test/avatars/${A}/1.png`, bio: '' } });
  const res = data<{ url: string }>(await call(photo, 'resolveAvatar', { ownerId: A }));
  assert.ok(res.url.startsWith('https://'));
  const lastRequest = cloud.tempUrlRequests[cloud.tempUrlRequests.length - 1];
  assert.deepEqual(lastRequest, [`cloud://lumaland-test/avatars/${A}/1.png`]);
  expectFail(await call(photo, 'resolveAvatar', { ownerId: 'x; drop' }), 'INVALID');
  expectFail(await call(photo, 'resolveAvatar', {}), 'INVALID');
});
