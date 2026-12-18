import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../cloudfunctions/geo/index';
import { FakeCloud } from './helpers/fake-cloud';
import { call, expectFail } from './helpers/fixtures';
import * as lbs from '../shared/server/tencent-lbs';

const savedKeys: Record<string, string | undefined> = {};

function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>): Promise<void> {
  for (const k of ['TENCENT_LBS_KEY', 'TENCENT_LBS_SK']) {
    savedKeys[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  return fn().finally(() => {
    for (const k of Object.keys(savedKeys)) {
      if (savedKeys[k] === undefined) delete process.env[k];
      else process.env[k] = savedKeys[k];
    }
  });
}

test('geo: 未配置 KEY 时返回 NOT_CONFIGURED', async () => {
  const h = createHandler(new FakeCloud());
  await withEnv({ TENCENT_LBS_KEY: undefined, TENCENT_LBS_SK: undefined }, async () => {
    expectFail(await call(h, 'search', { keyword: '故宫' }), 'NOT_CONFIGURED');
    expectFail(await call(h, 'regeocode', { lng: 116.4, lat: 39.9 }), 'NOT_CONFIGURED');
  });
  await withEnv({ TENCENT_LBS_KEY: '   ', TENCENT_LBS_SK: undefined }, async () => {
    expectFail(await call(h, 'search', { keyword: '故宫' }), 'NOT_CONFIGURED');
  });
});

test('geo: 非法输入返回 INVALID（在发起网络请求之前）', async () => {
  const h = createHandler(new FakeCloud());
  await withEnv({ TENCENT_LBS_KEY: 'test-key', TENCENT_LBS_SK: undefined }, async () => {
    for (const keyword of ['', '   ', 'x'.repeat(41), 42, null, undefined]) {
      expectFail(await call(h, 'search', { keyword }), 'INVALID');
    }
    for (const near of [{ lng: 200, lat: 39.9 }, { lng: 116.4, lat: 60 }, { lng: 'a', lat: 39.9 }, { lng: 116.4 }, 'x']) {
      expectFail(await call(h, 'search', { keyword: '公园', near }), 'INVALID');
    }
    for (const p of [{ lng: 72, lat: 39.9 }, { lng: 136.1, lat: 39.9 }, { lng: 116.4, lat: 2 }, { lng: 116.4, lat: 55 }, {}, { lng: null, lat: null }]) {
      expectFail(await call(h, 'regeocode', p), 'INVALID');
    }
    expectFail(await call(h, 'regeocode', undefined), 'INVALID');
    expectFail(await call(h, 'search', undefined), 'INVALID');
    expectFail(await call(h, 'reverse', {}), 'INVALID');
  });
});

test('geo: 签名参数按 key 升序拼接并对固定输入得到确定的 MD5', () => {
  const params = { keyword: '酒店', boundary: 'nearby(39.9,116.4,1000)', page_size: 10, output: 'json', key: 'KEY123' };
  assert.equal(lbs.sortedQueryString(params), 'boundary=nearby(39.9,116.4,1000)&key=KEY123&keyword=酒店&output=json&page_size=10');
  // 期望值由 node:crypto 对上面的原文独立计算得到
  assert.equal(lbs.signRequest('apis.map.qq.com', '/ws/place/v1/search', params, 'SK'), '91395736c3379718c8f567db7365d362');
  assert.equal(lbs.signRequest('apis.map.qq.com', '/ws/place/v1/search', { ...params, sig: 'ignored' }, 'SK'), '91395736c3379718c8f567db7365d362');
  assert.match(lbs.signRequest('apis.map.qq.com', '/x', { a: 1 }, 'sk'), /^[0-9a-f]{32}$/);
  const url = lbs.buildRequestUrl('apis.map.qq.com', '/ws/place/v1/search', params, 'SK');
  assert.ok(url.startsWith('https://apis.map.qq.com/ws/place/v1/search?'));
  assert.ok(url.includes(`sig=${lbs.signRequest('apis.map.qq.com', '/ws/place/v1/search', params, 'SK')}`));
  assert.ok(url.includes(`keyword=${encodeURIComponent('酒店')}`));
  assert.equal(lbs.buildRequestUrl('h', '/p', { b: 2, a: 1 }), 'https://h/p?a=1&b=2');
});

test('geo: search 构造正确的请求并把结果映射为 PlaceSuggestion（直辖市归并到省级代码）', async () => {
  const urls: string[] = [];
  const transport: lbs.Transport = async (url) => {
    urls.push(url);
    return {
      status: 0,
      message: 'query ok',
      data: [
        { id: '1', title: '故宫博物院', address: '北京市东城区景山前街4号', category: '旅游景点', location: { lat: 39.916527, lng: 116.397128 }, ad_info: { adcode: 110101, province: '北京市', city: '北京市', district: '东城区' } },
        { id: '2', title: '深圳湾公园', address: '深圳市南山区', location: { lat: 22.500929, lng: 113.946411 }, ad_info: { adcode: 440305, province: '广东省', city: '深圳市', district: '南山区' } },
        { id: '3', title: '没有坐标的脏数据', address: '', location: null, ad_info: { adcode: 110101 } },
      ],
    };
  };
  const client = lbs.createLbsClient({ key: 'K', sk: 'SK' }, transport);
  const res = await client.search('公园', { lng: 116.4, lat: 39.9 });
  assert.equal(res.provider, 'tencent');
  assert.equal(res.items.length, 2);
  assert.deepEqual(res.items[0], {
    name: '故宫博物院',
    address: '北京市东城区景山前街4号',
    lng: 116.397128,
    lat: 39.916527,
    provinceCode: 110000,
    provinceName: '北京市',
    cityCode: 110000,
    cityName: '北京市',
    districtName: '东城区',
  });
  assert.equal(res.items[1].cityCode, 440300);
  assert.equal(res.items[1].cityName, '深圳市');
  assert.equal(res.items[1].provinceCode, 440000);

  const url = new URL(urls[0]);
  const q = url.searchParams;
  assert.equal(`${url.hostname}${url.pathname}`, 'apis.map.qq.com/ws/place/v1/search');
  assert.equal(q.get('boundary'), 'nearby(39.9,116.4,50000)', 'nearby 的顺序为 纬度,经度,半径');
  assert.equal(q.get('orderby'), '_distance');
  assert.equal(q.get('page_size'), '10');
  assert.equal(q.get('output'), 'json');
  assert.equal(q.get('key'), 'K');
  assert.equal(q.get('keyword'), '公园');
  assert.ok(q.get('sig') && /^[0-9a-f]{32}$/.test(q.get('sig') as string));

  await client.search('公园');
  assert.equal(new URL(urls[1]).searchParams.get('boundary'), 'region(全国,0,0,0,0)');
  assert.equal(new URL(urls[1]).searchParams.get('orderby'), null);
});

test('geo: regeocode 映射行政区划并返回地址', async () => {
  const urls: string[] = [];
  const transport: lbs.Transport = async (url) => {
    urls.push(url);
    return {
      status: 0,
      result: {
        address: '北京市东城区景山前街4号',
        location: { lat: 39.916527, lng: 116.397128 },
        address_component: { province: '北京市', city: '北京市', district: '东城区', street: '景山前街', street_number: '景山前街4号' },
        ad_info: { adcode: 110101, province: '北京市', city: '北京市', district: '东城区' },
      },
    };
  };
  const client = lbs.createLbsClient({ key: 'K' }, transport);
  const res = await client.regeocode(116.397128, 39.916527);
  assert.deepEqual(res.region, { provinceCode: 110000, provinceName: '北京市', cityCode: 110000, cityName: '北京市', districtName: '东城区', address: '北京市东城区景山前街4号' });
  assert.equal(new URL(urls[0]).searchParams.get('location'), '39.916527,116.397128', 'location 的顺序为 纬度,经度');
  assert.equal(new URL(urls[0]).searchParams.get('get_poi'), '0');
});

test('geo: 服务端错误被映射为通用提示，不泄露内部信息', async () => {
  const transport: lbs.Transport = async () => ({ status: 120, message: 'qps exceeded' });
  await assert.rejects(lbs.createLbsClient({ key: 'K' }, transport).search('公园'), (e: unknown) => (e as { code?: string }).code === 'RATE_LIMITED');
  const failing: lbs.Transport = async () => ({ status: 190, message: 'invalid key' });
  await assert.rejects(lbs.createLbsClient({ key: 'K' }, failing).search('公园'), (e: unknown) => (e as { code?: string }).code === 'INTERNAL' && !/invalid key/.test((e as Error).message));

  const h = createHandler(new FakeCloud());
  await withEnv({ TENCENT_LBS_KEY: 'test-key', TENCENT_LBS_SK: undefined }, async () => {
    // 发往真实网络地址的请求在本测试中不可用：这里只验证输入校验失败时不会触发网络调用
    const bad = await call(h, 'regeocode', { lng: 999, lat: 10 });
    expectFail(bad, 'INVALID');
  });
});
