import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFootprintInput, isValidProfileInput } from '../shared/validate';
import { MAX_PHOTOS } from '../shared/constants';
import { footprintInput } from './helpers/fixtures';
import type { FootprintInput } from '../shared/types';

test('validate: 合法的足迹输入通过校验并被归一化', () => {
  const r = validateFootprintInput(footprintInput({ name: '  故宫  ', tags: ['古迹', '古迹', ' '] }));
  assert.equal(r.valid, true);
  assert.deepEqual(r.errors, {});
  assert.ok(r.value);
  assert.equal(r.value.name, '故宫');
  assert.deepEqual(r.value.tags, ['古迹']);
  // 私密为默认：只有明确传 true 才公开
  assert.equal(r.value.isPublic, false);
  assert.equal(validateFootprintInput(footprintInput({ isPublic: true })).value?.isPublic, true);
  assert.equal(validateFootprintInput(footprintInput({ isPublic: 'true' as unknown as boolean })).value?.isPublic, false);
});

test('validate: 缺少名称被拒绝', () => {
  const r = validateFootprintInput(footprintInput({ name: '   ' }));
  assert.equal(r.valid, false);
  assert.equal(r.errors.name, '请填写地点名称');
});

test('validate: 坐标超出范围或非数字被拒绝', () => {
  for (const loc of [{ lng: 170, lat: 39.9 }, { lng: 116.4, lat: 60 }, { lng: 'x', lat: 39.9 }, { lng: null, lat: null }]) {
    const r = validateFootprintInput(footprintInput({ location: { ...footprintInput().location, ...loc } as FootprintInput['location'] }));
    assert.equal(r.valid, false, JSON.stringify(loc));
    assert.ok(r.errors.location, JSON.stringify(loc));
  }
});

test('validate: 未来日期与非法日期被拒绝', () => {
  const future = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal(validateFootprintInput(footprintInput({ visitedAt: future })).errors.visitedAt, '到访日期不能晚于今天');
  assert.equal(validateFootprintInput(footprintInput({ visitedAt: '2024-02-30' })).errors.visitedAt, '请选择到访日期');
  assert.equal(validateFootprintInput(footprintInput({ visitedAt: '2024/05/01' })).errors.visitedAt, '请选择到访日期');
  // 今天（UTC+8）是允许的
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal(validateFootprintInput(footprintInput({ visitedAt: today })).errors.visitedAt, undefined);
});

test('validate: 超过 9 张照片被拒绝', () => {
  const photos = Array.from({ length: MAX_PHOTOS + 1 }, (_, i) => ({ fileId: `cloud://env/footprints/u/${i}.jpg` }));
  const r = validateFootprintInput(footprintInput({ photos }));
  assert.equal(r.valid, false);
  assert.equal(r.errors.photos, `最多上传 ${MAX_PHOTOS} 张照片`);
  const ok = validateFootprintInput(footprintInput({ photos: photos.slice(0, MAX_PHOTOS) }));
  assert.equal(ok.valid, true);
});

test('validate: 城市与省份不匹配被拒绝', () => {
  const base = footprintInput().location;
  const r = validateFootprintInput(footprintInput({ location: { ...base, provinceCode: 440000, provinceName: '广东省' } }));
  assert.equal(r.valid, false);
  assert.equal(r.errors.region, '城市与省份不匹配');
  // 直辖市的区级代码会被归一化到省级代码
  const m = validateFootprintInput(footprintInput({ location: { ...base, cityCode: 110101 } }));
  assert.equal(m.valid, true);
  assert.equal(m.value?.location.cityCode, 110000);
});

test('validate: 非云存储或伪造的 fileId 被拒绝', () => {
  assert.equal(validateFootprintInput(footprintInput({ photos: [{ fileId: 'https://evil.example/a.jpg' }] })).errors.photos, '照片尚未上传完成');
  assert.equal(validateFootprintInput(footprintInput({ photos: [{ fileId: '' }] })).errors.photos, '照片尚未上传完成');
  assert.equal(validateFootprintInput(footprintInput({ photos: [{}] as unknown as FootprintInput['photos'] })).errors.photos, '照片尚未上传完成');
});

test('validate: 非法分类与评分被拒绝', () => {
  assert.equal(validateFootprintInput(footprintInput({ category: 'park' as never })).errors.category, '请选择地点分类');
  assert.equal(validateFootprintInput(footprintInput({ rating: 9 })).errors.rating, '评分需在 1 到 5 星之间');
  assert.equal(validateFootprintInput(footprintInput({ rating: 0 })).errors.rating, undefined);
});

test('validate: 资料校验', () => {
  assert.equal(isValidProfileInput({ nickname: '小明', avatarUrl: '', bio: '' }).valid, true);
  assert.equal(isValidProfileInput({ nickname: '', avatarUrl: '', bio: '' }).valid, false);
  assert.equal(isValidProfileInput({ nickname: 'x'.repeat(17), avatarUrl: '', bio: '' }).valid, false);
  assert.equal(isValidProfileInput({ nickname: '小明', avatarUrl: 'https://evil.example/a.png', bio: '' }).valid, false);
  assert.equal(isValidProfileInput({ nickname: '小明', avatarUrl: 'cloud://env/avatars/u/a.png', bio: '' }).valid, true);
  assert.equal(isValidProfileInput({ nickname: '小明', avatarUrl: '', bio: 'b'.repeat(61) }).valid, false);
});
