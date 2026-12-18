import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../cloudfunctions/footprint/index';
import { FakeCloud } from './helpers/fake-cloud';
import { A, B, call, data, expectFail, footprintInput, fpFile, Item, loginAs } from './helpers/fixtures';

async function seedPrivate(cloud: FakeCloud): Promise<string> {
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const created = data<Item>(await call(h, 'create', footprintInput({ photos: [{ fileId: fpFile(A, 1) }, { fileId: fpFile(A, 2) }] })));
  return created.item._id;
}

test('privacy: create 绑定调用者为 owner，默认私密，忽略客户端伪造的 ownerId', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const payload = { ...footprintInput(), ownerId: B, _id: 'fake', createdAt: 1 } as Record<string, unknown>;
  const { item } = data<Item>(await call(h, 'create', payload));
  assert.equal(item.ownerId, A);
  assert.equal(item.isPublic, false);
  assert.notEqual(item._id, 'fake');
  assert.equal(typeof item.createdAt, 'number');
  assert.equal(item.updatedAt, item.createdAt);
  const stored = cloud.db.dump('footprints');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].ownerId, A);
});

test('privacy: B 无法读取/修改/删除 A 的私密足迹，且记录与存储均无副作用', async () => {
  const cloud = new FakeCloud();
  const id = await seedPrivate(cloud);
  loginAs(cloud, B);
  const h = createHandler(cloud);

  expectFail(await call(h, 'get', { _id: id }), 'NOT_FOUND');
  expectFail(await call(h, 'update', { _id: id, data: footprintInput({ name: '被篡改', photos: [] }) }), 'NOT_FOUND');
  expectFail(await call(h, 'remove', { _id: id }), 'NOT_FOUND');

  const stored = cloud.db.dump('footprints');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].name, '故宫');
  assert.equal(stored[0].photos.length, 2);
  assert.equal(stored[0].ownerId, A);
  assert.deepEqual(cloud.deletedFiles, [], '他人操作不得触发任何存储删除');
});

test('privacy: 不存在的记录同样返回 NOT_FOUND，不泄露存在性', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  expectFail(await call(h, 'get', { _id: 'missing' }), 'NOT_FOUND');
  expectFail(await call(h, 'update', { _id: 'missing', data: footprintInput() }), 'NOT_FOUND');
  expectFail(await call(h, 'remove', { _id: 'missing' }), 'NOT_FOUND');
});

test('privacy: A 公开后 B 可读；A 取消公开后 B 的下一次读取立即失败', async () => {
  const cloud = new FakeCloud();
  const id = await seedPrivate(cloud);

  loginAs(cloud, A);
  const ha = createHandler(cloud);
  const published = data<Item>(await call(ha, 'update', { _id: id, data: footprintInput({ isPublic: true, photos: [{ fileId: fpFile(A, 1) }] }) }));
  assert.equal(published.item.isPublic, true);

  loginAs(cloud, B);
  const hb = createHandler(cloud);
  const seen = data<Item>(await call(hb, 'get', { _id: id }));
  assert.equal(seen.item._id, id);
  assert.equal(seen.item.name, '故宫');

  loginAs(cloud, A);
  data(await call(ha, 'update', { _id: id, data: footprintInput({ isPublic: false, photos: [{ fileId: fpFile(A, 1) }] }) }));
  loginAs(cloud, B);
  expectFail(await call(hb, 'get', { _id: id }), 'NOT_FOUND');
});

test('privacy: update 整体替换可编辑字段，并在数据库更新成功后删除被移除的照片', async () => {
  const cloud = new FakeCloud();
  const id = await seedPrivate(cloud);
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const res = data<Item>(
    await call(h, 'update', { _id: id, data: footprintInput({ name: '景山公园', rating: 4, photos: [{ fileId: fpFile(A, 1) }, { fileId: fpFile(A, 3) }], tags: ['公园'] }) }),
  );
  assert.equal(res.item.name, '景山公园');
  assert.deepEqual(res.item.tags, ['公园']);
  assert.deepEqual(res.item.photos.map((p) => p.fileId), [fpFile(A, 1), fpFile(A, 3)]);
  assert.ok(res.item.updatedAt >= res.item.createdAt);
  const stored = cloud.db.dump('footprints')[0];
  assert.equal(stored.name, '景山公园');
  assert.equal(stored.ownerId, A);
  assert.deepEqual(cloud.deletedFiles, [fpFile(A, 2)], '只删除被移除的那张');
});

test('privacy: update 校验失败时不修改记录也不删除文件', async () => {
  const cloud = new FakeCloud();
  const id = await seedPrivate(cloud);
  loginAs(cloud, A);
  const h = createHandler(cloud);
  expectFail(await call(h, 'update', { _id: id, data: footprintInput({ name: '' }) }), 'INVALID');
  expectFail(await call(h, 'update', { _id: id, data: footprintInput({ photos: [{ fileId: fpFile(B, 9) }] }) }), 'INVALID');
  assert.equal(cloud.db.dump('footprints')[0].photos.length, 2);
  assert.deepEqual(cloud.deletedFiles, []);
});

test('privacy: remove 删除文档后再删除其照片文件；重复删除返回 NOT_FOUND', async () => {
  const cloud = new FakeCloud();
  const id = await seedPrivate(cloud);
  loginAs(cloud, A);
  const h = createHandler(cloud);
  assert.deepEqual(data(await call(h, 'remove', { _id: id })), {});
  assert.equal(cloud.db.dump('footprints').length, 0);
  assert.deepEqual(cloud.deletedFiles.sort(), [fpFile(A, 1), fpFile(A, 2)].sort());
  expectFail(await call(h, 'remove', { _id: id }), 'NOT_FOUND');
  expectFail(await call(h, 'get', { _id: id }), 'NOT_FOUND');
});

test('privacy: B 的 list 永远不包含 A 的记录（即使 A 已公开）', async () => {
  const cloud = new FakeCloud();
  const idA = await seedPrivate(cloud);
  loginAs(cloud, A);
  data(await call(createHandler(cloud), 'update', { _id: idA, data: footprintInput({ isPublic: true }) }));
  loginAs(cloud, B);
  const h = createHandler(cloud);
  const page1 = data<{ page: { list: Array<{ _id: string; ownerId: string }>; total: number } }>(await call(h, 'list'));
  assert.equal(page1.page.total, 0);
  assert.deepEqual(page1.page.list, []);

  data(await call(h, 'create', footprintInput({ name: 'B 的地方' })));
  const page2 = data<{ page: { list: Array<{ _id: string; ownerId: string }>; total: number } }>(await call(h, 'list'));
  assert.equal(page2.page.total, 1);
  assert.ok(page2.page.list.every((f) => f.ownerId === B));
  assert.ok(!page2.page.list.some((f) => f._id === idA));
});
