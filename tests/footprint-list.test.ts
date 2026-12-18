import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../cloudfunctions/footprint/index';
import { FakeCloud } from './helpers/fake-cloud';
import { A, B, call, data, expectFail, footprintInput, fpFile, Item, ItemPage, loginAs } from './helpers/fixtures';
import type { ApiResult } from '../shared/types';

async function seed(cloud: FakeCloud): Promise<void> {
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const rows: Array<[string, string, string, number, number, string]> = [
    // name, address, visitedAt, provinceCode, cityCode, category
    ['故宫', '北京市东城区景山前街4号', '2024-05-01', 110000, 110000, 'scenic'],
    ['景山公园(北门)', '北京市西城区景山前街', '2024-05-01', 110000, 110000, 'fun'],
    ['外滩', '上海市黄浦区中山东一路', '2024-07-15', 310000, 310000, 'scenic'],
    ['深圳湾公园', '深圳市南山区', '2023-11-20', 440000, 440300, 'nature'],
    ['海底捞(南山店)', '深圳市南山区', '2023-02-02', 440000, 440300, 'restaurant'],
    ['老家', '', '2022-01-01', 440000, 440300, 'other'],
  ];
  for (const [name, address, visitedAt, provinceCode, cityCode, category] of rows) {
    await call(h, 'create', footprintInput({ name, category: category as never, visitedAt, location: { ...footprintInput().location, address, provinceCode, cityCode } }));
  }
  loginAs(cloud, B);
  await call(createHandler(cloud), 'create', footprintInput({ name: 'B 的故宫', visitedAt: '2025-12-01' }));
  loginAs(cloud, A);
}

test('list: 按到访日期倒序，分页正确（默认每页 20，最大 50）', async () => {
  const cloud = new FakeCloud();
  await seed(cloud);
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const page = data<ItemPage>(await call(h, 'list'));
  assert.equal(page.page.total, 6);
  assert.equal(page.page.list.length, 6);
  assert.equal(page.page.hasMore, false);
  assert.deepEqual(
    page.page.list.map((f) => f.visitedAt),
    ['2024-07-15', '2024-05-01', '2024-05-01', '2023-11-20', '2023-02-02', '2022-01-01'],
  );
  assert.ok(page.page.list.every((f) => f.ownerId === A));

  const p1 = data<ItemPage>(await call(h, 'list', { page: 1, pageSize: 2 }));
  assert.equal(p1.page.list.length, 2);
  assert.equal(p1.page.total, 6);
  assert.equal(p1.page.hasMore, true);
  const p2 = data<ItemPage>(await call(h, 'list', { page: 2, pageSize: 2 }));
  assert.equal(p2.page.list.length, 2);
  assert.equal(p2.page.hasMore, true);
  assert.notEqual(p2.page.list[0]._id, p1.page.list[0]._id);
  const p3 = data<ItemPage>(await call(h, 'list', { page: 3, pageSize: 2 }));
  assert.equal(p3.page.list.length, 2);
  assert.equal(p3.page.hasMore, false);
  const p4 = data<ItemPage>(await call(h, 'list', { page: 4, pageSize: 2 }));
  assert.equal(p4.page.list.length, 0);
  assert.equal(p4.page.hasMore, false);
  assert.equal(p4.page.total, 6);

  const capped = data<ItemPage>(await call(h, 'list', { pageSize: 500 }));
  assert.ok(capped.page.list.length <= 50);
  expectFail(await call(h, 'list', { page: 0 }), 'INVALID');
  expectFail(await call(h, 'list', { pageSize: -1 }), 'INVALID');
});

test('list: 筛选条件与分页组合', async () => {
  const cloud = new FakeCloud();
  await seed(cloud);
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const names = async (res: Promise<ApiResult<unknown>>) => data<ItemPage>(await res).page.list.map((f) => f.name);

  const y2024 = data<ItemPage>(await call(h, 'list', { filter: { year: 2024 } }));
  assert.equal(y2024.page.total, 3);
  assert.deepEqual(await names(call(h, 'list', { filter: { year: 2023 } })), ['深圳湾公园', '海底捞(南山店)']);
  assert.deepEqual(await names(call(h, 'list', { filter: { year: 2023, month: 2 } })), ['海底捞(南山店)']);
  assert.deepEqual(await names(call(h, 'list', { filter: { year: 2023, month: 12 } })), []);
  // 两条记录到访日期相同，彼此顺序由毫秒级的 createdAt 决定，此处只断言集合
  assert.deepEqual((await names(call(h, 'list', { filter: { year: 2024, month: 5 } }))).sort(), ['故宫', '景山公园(北门)']);
  assert.deepEqual(await names(call(h, 'list', { filter: { category: 'restaurant' } })), ['海底捞(南山店)']);
  assert.deepEqual(await names(call(h, 'list', { filter: { provinceCode: 310000 } })), ['外滩']);
  assert.deepEqual(await names(call(h, 'list', { filter: { cityCode: 440300 } })), ['深圳湾公园', '海底捞(南山店)', '老家']);
  assert.deepEqual(await names(call(h, 'list', { filter: { provinceCode: 440000, category: 'nature' } })), ['深圳湾公园']);

  const paged = data<ItemPage>(await call(h, 'list', { filter: { cityCode: 440300 }, page: 2, pageSize: 2 }));
  assert.equal(paged.page.total, 3);
  assert.equal(paged.page.list.length, 1);
  assert.equal(paged.page.hasMore, false);

  expectFail(await call(h, 'list', { filter: { month: 5 } }), 'INVALID');
  expectFail(await call(h, 'list', { filter: { year: 'x' } }), 'INVALID');
  expectFail(await call(h, 'list', { filter: { category: 'nope' } }), 'INVALID');
});

test('list: 关键词子串匹配，正则特殊字符不会导致崩溃或被当作正则', async () => {
  const cloud = new FakeCloud();
  await seed(cloud);
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const names = async (keyword: string) => data<ItemPage>(await call(h, 'list', { filter: { keyword } })).page.list.map((f) => f.name);

  assert.deepEqual(await names('公园'), ['景山公园(北门)', '深圳湾公园']);
  assert.deepEqual((await names('景山前街')).sort(), ['故宫', '景山公园(北门)'], '地址子串');
  assert.deepEqual(await names('南山店'), ['海底捞(南山店)']);
  // "(" 作为字面量匹配；若未转义会成为非法/任意正则
  assert.deepEqual(await names('('), ['景山公园(北门)', '海底捞(南山店)']);
  assert.deepEqual(await names('公园(北门)'), ['景山公园(北门)']);
  assert.deepEqual(await names('.*'), []);
  assert.deepEqual(await names('^故宫$'), []);
  assert.deepEqual(await names('故宫'), ['故宫']);
  assert.deepEqual(await names('  故宫  '), ['故宫']);
  assert.deepEqual(await names('不存在的名字'), []);
  expectFail(await call(h, 'list', { filter: { keyword: 'a'.repeat(41) } }), 'INVALID');
  expectFail(await call(h, 'list', { filter: { keyword: 42 } }), 'INVALID');
});

test('list: 关键词匹配标签，且与年份筛选叠加', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  await call(h, 'create', footprintInput({ name: '甲', tags: ['海边', '周末'], visitedAt: '2024-03-03' }));
  await call(h, 'create', footprintInput({ name: '乙', tags: ['海边'], visitedAt: '2022-03-03' }));
  const names = async (filter: Record<string, unknown>) => data<ItemPage>(await call(h, 'list', { filter })).page.list.map((f) => f.name);
  assert.deepEqual(await names({ keyword: '海边' }), ['甲', '乙']);
  assert.deepEqual(await names({ keyword: '海边', year: 2024 }), ['甲']);
  assert.deepEqual(await names({ keyword: '周末' }), ['甲']);
});

test('list: 私密与公开的本人记录都出现在列表中', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  data(await call(h, 'create', footprintInput({ name: '公开', isPublic: true, visitedAt: '2024-06-06' })));
  data(await call(h, 'create', footprintInput({ name: '私密', visitedAt: '2024-06-07' })));
  const page = data<ItemPage>(await call(h, 'list'));
  assert.deepEqual(page.page.list.map((f) => f.name), ['私密', '公开']);
  assert.equal(page.page.list[1].photos.length, 0);
});

test('list: urls 以返回的足迹 _id 为键，只包含本人记录的照片，单个文件失败只是省略', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const h = createHandler(cloud);
  const withTwo = data<Item>(await call(h, 'create', footprintInput({ name: '两张', visitedAt: '2024-06-01', photos: [{ fileId: fpFile(A, 1) }, { fileId: fpFile(A, 2) }] })));
  const noPhoto = data<Item>(await call(h, 'create', footprintInput({ name: '无图', visitedAt: '2024-06-02' })));
  const one = data<Item>(await call(h, 'create', footprintInput({ name: '一张', visitedAt: '2024-06-03', photos: [{ fileId: fpFile(A, 3) }] })));
  loginAs(cloud, B);
  const b = data<Item>(await call(createHandler(cloud), 'create', footprintInput({ name: 'B 的', visitedAt: '2024-06-04', photos: [{ fileId: fpFile(B, 1) }] })));
  loginAs(cloud, A);

  const page = data<ItemPage>(await call(h, 'list'));
  const ids = page.page.list.map((f) => f._id);
  assert.ok(ids.includes(b.item._id) === false, '他人的记录不应出现在列表中');
  assert.deepEqual(Object.keys(page.urls).sort(), [withTwo.item._id, one.item._id].sort(), '键为返回的足迹 _id，无照片的记录没有条目');
  assert.ok(page.urls[noPhoto.item._id] === undefined);
  assert.deepEqual(Object.keys(page.urls[withTwo.item._id]).sort(), [fpFile(A, 1), fpFile(A, 2)].sort());
  assert.ok(page.urls[withTwo.item._id][fpFile(A, 1)].startsWith('https://'));
  assert.deepEqual(Object.keys(page.urls[one.item._id]), [fpFile(A, 3)]);
  // 所有临时链接请求都只针对本人的文件，且批量进行
  const requested = cloud.tempUrlRequests.flat();
  assert.equal(cloud.tempUrlRequests.length, 1, '一页内的照片应合并为一次 getTempFileURL 调用');
  assert.ok(requested.every((id) => id.includes(`/footprints/${A}/`)));
  assert.ok(!requested.includes(fpFile(B, 1)));

  // 某个文件换取失败：只省略该文件，列表本身仍然成功
  cloud.tempUrlFailures.add(fpFile(A, 1));
  const partial = data<ItemPage>(await call(h, 'list'));
  assert.deepEqual(Object.keys(partial.urls[withTwo.item._id]), [fpFile(A, 2)]);
  assert.deepEqual(Object.keys(partial.urls[one.item._id]), [fpFile(A, 3)]);

  // 其它用户调用 list 时，urls 中绝不包含本人的记录
  loginAs(cloud, B);
  const asB = data<ItemPage>(await call(createHandler(cloud), 'list'));
  assert.deepEqual(Object.keys(asB.urls), [b.item._id]);
});
