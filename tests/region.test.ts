import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCityCode, normalizeProvinceCode, provinceOfCity, isMunicipality } from '../shared/region';

test('region: 普通地级市保留地级代码', () => {
  assert.equal(normalizeCityCode(440300), 440300); // 深圳市
  assert.equal(normalizeCityCode(440305), 440300); // 南山区 → 深圳
  assert.equal(normalizeCityCode(510101), 510100); // 成都市锦江区 → 成都
  assert.equal(normalizeCityCode(710101), 710100); // 台湾地区按同一规则截取到地级
});

test('region: 直辖市与港澳的区县归并到省级代码', () => {
  assert.equal(normalizeCityCode(110101), 110000); // 北京东城区
  assert.equal(normalizeCityCode(310115), 310000); // 上海浦东新区
  assert.equal(normalizeCityCode(500103), 500000); // 重庆渝中区
  assert.equal(normalizeCityCode(810101), 810000); // 香港中西区
  assert.equal(normalizeCityCode(820002), 820000); // 澳门
  assert.ok(isMunicipality(110000) && isMunicipality(810000) && !isMunicipality(440000));
});

test('region: 非法值返回 null', () => {
  for (const v of ['110101', 110101.5, 0, -1, 999999, 12345, null, undefined, NaN, 830000]) {
    assert.equal(normalizeCityCode(v), null, `cityCode(${String(v)})`);
    assert.equal(normalizeProvinceCode(v), null, `provinceCode(${String(v)})`);
  }
  assert.equal(normalizeCityCode(650100), 650100); // 乌鲁木齐（省级 650000 合法）
  assert.equal(normalizeCityCode(659001), 659000, '自治区直辖县级行政单位按规则截取到地级');
});

test('region: 省级归一化与城市所属省份', () => {
  assert.equal(normalizeProvinceCode(110101), 110000);
  assert.equal(normalizeProvinceCode(440305), 440000);
  assert.equal(normalizeProvinceCode(440000), 440000);
  assert.equal(provinceOfCity(440300), 440000);
  assert.equal(provinceOfCity(110000), 110000);
});
