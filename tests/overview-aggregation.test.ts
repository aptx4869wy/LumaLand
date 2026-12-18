import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as createMap } from '../cloudfunctions/map/index';
import { createHandler as createFootprint } from '../cloudfunctions/footprint/index';
import { FakeCloud } from './helpers/fake-cloud';
import { A, B, call, data, expectFail, footprintInput, fpFile, Item, loginAs } from './helpers/fixtures';

const shenzhen = footprintInput({
  name: '深圳湾公园',
  category: 'nature',
  description: '海风很舒服',
  visitedAt: '2023-11-20',
  location: { lng: 113.95, lat: 22.5, provinceCode: 440000, provinceName: '广东省', cityCode: 440300, cityName: '深圳市', districtName: '南山区' },
});

const beijingRich = footprintInput({ name: '故宫', visitedAt: '2024-05-01', photos: [{ fileId: fpFile(A, 1) }] });
const beijingPlain = footprintInput({ name: '景山公园', category: 'fun', visitedAt: '2024-01-15', rating: 0, tags: [] });

type Overview = import('../shared/types').MapOverview;

async function seedTwoUsers(cloud: FakeCloud): Promise<{ idsA: string[]; idB: string }> {
  loginAs(cloud, A);
  const ha = createFootprint(cloud);
  const idsA: string[] = [];
  for (const input of [beijingPlain, beijingRich, shenzhen]) {
    idsA.push(data<Item>(await call(ha, 'create', input)).item._id);
  }
  loginAs(cloud, B);
  const idB = data<Item>(
    await call(createFootprint(cloud), 'create', footprintInput({ name: '外滩', visitedAt: '2025-01-01', location: { lng: 121.49, lat: 31.24, provinceCode: 310000, provinceName: '上海市', cityCode: 310000, cityName: '上海市' } })),
  ).item._id;
  return { idsA, idB };
}

test('overview: overview 按省份与城市聚合 count / rich，统计字段正确', async () => {
  const cloud = new FakeCloud();
  await seedTwoUsers(cloud);
  loginAs(cloud, A);
  const { overview } = data<{ overview: Overview }>(await call(createMap(cloud), 'overview'));

  assert.deepEqual(overview.provinces, { 110000: { count: 2, rich: 1 }, 440000: { count: 1, rich: 1 } });
  assert.deepEqual(overview.cities, { 110000: { count: 2, rich: 1 }, 440300: { count: 1, rich: 1 } });

  assert.equal(overview.stats.provinceCount, 2);
  assert.equal(overview.stats.cityCount, 2);
  assert.equal(overview.stats.footprintCount, 3);
  assert.equal(overview.stats.photoCount, 1);
  assert.equal(overview.stats.firstVisitedAt, '2023-11-20');
  assert.equal(overview.stats.lastVisitedAt, '2024-05-01');
  assert.deepEqual(overview.stats.categories, { scenic: 1, fun: 1, nature: 1 });
  assert.deepEqual(overview.stats.topCities, [
    { code: 110000, name: '北京市', count: 2 },
    { code: 440300, name: '深圳市', count: 1 },
  ]);
});

test('overview: points 只包含调用者自己的记录', async () => {
  const cloud = new FakeCloud();
  const { idsA, idB } = await seedTwoUsers(cloud);
  loginAs(cloud, A);
  const { overview } = data<{ overview: Overview }>(await call(createMap(cloud), 'overview'));
  assert.equal(overview.points.length, 3);
  assert.deepEqual(overview.points.map((p) => p._id).sort(), [...idsA].sort());
  assert.ok(!overview.points.some((p) => p._id === idB));
  assert.ok(overview.points.every((p) => typeof p.lng === 'number' && typeof p.lat === 'number' && p.provinceCode && p.cityCode));
  // 时光机与信息卡依赖的字段：名称、到访日期、是否有详细记录、照片数与城市名
  assert.ok(overview.points.every((p) => typeof p.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.visitedAt) && typeof p.rich === 'boolean'));
  assert.ok(overview.points.every((p) => typeof p.photos === 'number' && typeof p.cityName === 'string'));
  assert.equal(
    overview.points.reduce((sum, p) => sum + p.photos, 0),
    overview.stats.photoCount,
  );
  const bj = overview.points.find((p) => p._id === idsA[0]);
  assert.ok(bj);
  assert.equal(bj.lng, 116.397);
  assert.equal(bj.lat, 39.918);
  assert.equal(bj.cityCode, 110000);

  loginAs(cloud, B);
  const b = data<{ overview: Overview }>(await call(createMap(cloud), 'overview'));
  assert.deepEqual(b.overview.points.map((p) => p._id), [idB]);
  assert.deepEqual(b.overview.provinces, { 310000: { count: 1, rich: 0 } });
  assert.equal(b.overview.stats.footprintCount, 1);
});

test('overview: 没有足迹时返回空概览；缺少身份返回 UNAUTHORIZED', async () => {
  const cloud = new FakeCloud();
  loginAs(cloud, A);
  const { overview } = data<{ overview: Overview }>(await call(createMap(cloud), 'overview'));
  assert.deepEqual(overview.provinces, {});
  assert.deepEqual(overview.cities, {});
  assert.equal(overview.stats.footprintCount, 0);
  assert.equal(overview.stats.firstVisitedAt, null);
  assert.equal(overview.stats.lastVisitedAt, null);
  assert.deepEqual(overview.stats.topCities, []);
  assert.deepEqual(overview.points, []);
  loginAs(cloud, undefined);
  expectFail(await call(createMap(cloud), 'overview'), 'UNAUTHORIZED');
});

test('overview: 超过 1000 条足迹时全量分页读取', async () => {
  const cloud = new FakeCloud();
  const coll = cloud.db.collection('footprints');
  const total = 1005;
  for (let i = 0; i < total; i++) {
    const input = i % 2 === 0 ? shenzhen : beijingPlain;
    await coll.add({ data: { ...input, _id: `seed${String(i).padStart(5, '0')}`, ownerId: A, createdAt: i, updatedAt: i } });
  }
  await coll.add({ data: { ...shenzhen, _id: 'b1', ownerId: B, createdAt: 1, updatedAt: 1 } });
  loginAs(cloud, A);
  const { overview } = data<{ overview: Overview }>(await call(createMap(cloud), 'overview'));
  assert.equal(overview.stats.footprintCount, total);
  assert.equal(overview.points.length, total);
  assert.equal(overview.provinces[440000].count, 503);
  assert.equal(overview.provinces[110000].count, 502);
  assert.equal(overview.cities[440300].count, 503);
});
