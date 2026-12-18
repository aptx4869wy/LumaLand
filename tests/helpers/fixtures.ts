import type { Footprint, FootprintInput, Page, UserProfile } from '../../shared/types';
import type { ApiResult } from '../../shared/types';
import { FakeCloud } from './fake-cloud';

export const ENV = 'lumaland-test';
export const A = 'openid-user-aaaa';
export const B = 'openid-user-bbbb';

export type Handler = (event: unknown) => Promise<ApiResult<unknown>>;

export const fpFile = (openid: string, n: number | string) => `cloud://${ENV}/footprints/${openid}/${n}.jpg`;
export const avatarFile = (openid: string, n: number | string) => `cloud://${ENV}/avatars/${openid}/${n}.png`;

export function loginAs(cloud: FakeCloud, openid: string | undefined): void {
  cloud.state.openid = openid;
}

export function call(handler: Handler, action: string, payload?: unknown): Promise<ApiResult<unknown>> {
  return handler({ action, payload });
}

/** 可直接提交的合法足迹输入（北京 · 东城区） */
export function footprintInput(overrides: Partial<FootprintInput> = {}): FootprintInput {
  return {
    name: '故宫',
    category: 'scenic',
    location: {
      lng: 116.397,
      lat: 39.918,
      provinceCode: 110000,
      provinceName: '北京市',
      cityCode: 110000,
      cityName: '北京市',
      districtName: '东城区',
      address: '北京市东城区景山前街4号',
    },
    visitedAt: '2024-05-01',
    description: '',
    tags: ['古迹'],
    rating: 5,
    photos: [],
    isPublic: false,
    ...overrides,
  };
}

export function data<T = Record<string, any>>(res: ApiResult<unknown>): T {
  if (!res.ok) throw new Error(`expected ok result, got ${res.code}: ${res.message}`);
  return res.data as T;
}

export type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export function expectFail(res: ApiResult<unknown>, code: string): Failure {
  if (res.ok) throw new Error(`expected failure ${code}, got ok`);
  if (res.code !== code) throw new Error(`expected failure ${code}, got ${res.code}: ${res.message}`);
  return res;
}

export type Item = { item: Footprint };
export type ItemPage = { page: Page<Footprint>; urls: Record<string, Record<string, string>> };
export type UserResult = { user: UserProfile; isNew?: boolean };
