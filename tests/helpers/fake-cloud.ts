/**
 * wx-server-sdk 的内存假实现，覆盖云函数用到的子集：
 *   database()（where / orderBy / skip / limit / get / count / add / update / remove、command 比较与逻辑运算符、RegExp）
 *   getWXContext / init / DYNAMIC_CURRENT_ENV / getTempFileURL / deleteFile / logger
 * 语义尽量贴近真实服务：where 过滤、orderBy 多键排序、skip/limit 切片、默认最多返回 1000 条、
 * doc().get() 在文档不存在时抛错、add() 带 _id 时主键冲突抛错。
 */
import type {
  CloudRuntime,
  DbCollectionLike,
  DbCommandLike,
  DbDocLike,
  DbLike,
  DbLogger,
  DbQueryLike,
  WxContextLike,
} from '../../shared/server/runtime';

export interface FakeDoc {
  [key: string]: any;
}

interface Cmd {
  __fakeCmd: true;
  op: string;
  args: unknown[];
}

interface Rx {
  regexp: string;
  options: string;
}

type Order = [string, 'asc' | 'desc'];

const isCmd = (v: unknown): v is Cmd => !!v && typeof v === 'object' && (v as { __fakeCmd?: unknown }).__fakeCmd === true;
const isRx = (v: unknown): v is Rx => !!v && typeof v === 'object' && typeof (v as { regexp?: unknown }).regexp === 'string';
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !isCmd(v) && !isRx(v);

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

let idCounter = 0;
const genId = () => `id${++idCounter}_${Math.random().toString(36).slice(2, 10)}`;

function getPath(doc: FakeDoc, path: string): unknown {
  return path.split('.').reduce<any>((o, k) => (o == null ? undefined : o[k]), doc);
}

function setPath(doc: FakeDoc, path: string, value: unknown): void {
  const parts = path.split('.');
  let o: any = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!o[p] || typeof o[p] !== 'object') o[p] = {};
    o = o[p];
  }
  o[parts[parts.length - 1]] = clone(value);
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return NaN;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || !a || !b || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as FakeDoc)[k], (b as FakeDoc)[k]));
}

function regexTest(value: unknown, rx: Rx): boolean {
  const re = new RegExp(rx.regexp, rx.options);
  if (typeof value === 'string') return re.test(value);
  if (Array.isArray(value)) return value.some((v) => typeof v === 'string' && re.test(v));
  return false;
}

function evalCmd(doc: FakeDoc, key: string, cmd: Cmd): boolean {
  const v = getPath(doc, key);
  switch (cmd.op) {
    case 'eq':
      return deepEqual(v, cmd.args[0]);
    case 'neq':
      return !deepEqual(v, cmd.args[0]);
    case 'gt':
      return compareValues(v, cmd.args[0]) > 0;
    case 'gte':
      return compareValues(v, cmd.args[0]) >= 0;
    case 'lt':
      return compareValues(v, cmd.args[0]) < 0;
    case 'lte':
      return compareValues(v, cmd.args[0]) <= 0;
    case 'in':
      return Array.isArray(cmd.args[0]) && cmd.args[0].some((x) => deepEqual(v, x));
    case 'nin':
      return Array.isArray(cmd.args[0]) && !cmd.args[0].some((x) => deepEqual(v, x));
    case 'exists':
      return cmd.args[0] ? v !== undefined : v === undefined;
    case 'and':
      return cmd.args.every((a) => evalOperand(doc, key, a));
    case 'or':
      return cmd.args.some((a) => evalOperand(doc, key, a));
    case 'nor':
      return !cmd.args.some((a) => evalOperand(doc, key, a));
    default:
      throw new Error(`fake-cloud: unsupported command operator "${cmd.op}"`);
  }
}

/** 命令操作数按字段求值；普通对象操作数（如 _.or([{a:1},{b:2}])）按整条文档求值 */
function evalOperand(doc: FakeDoc, key: string, operand: unknown): boolean {
  if (isCmd(operand)) return evalCmd(doc, key, operand);
  if (isPlainObject(operand)) return matchCond(doc, operand);
  throw new Error('fake-cloud: logic command operand must be a command or a plain object');
}

function matchField(doc: FakeDoc, key: string, cond: unknown): boolean {
  if (isCmd(cond)) return evalCmd(doc, key, cond);
  if (isRx(cond)) return regexTest(getPath(doc, key), cond);
  return deepEqual(getPath(doc, key), cond);
}

function matchCond(doc: FakeDoc, cond: Record<string, unknown>): boolean {
  return Object.keys(cond).every((key) => matchField(doc, key, cond[key]));
}

function compareForSort(a: unknown, b: unknown): number {
  const rank = (v: unknown) => (v === undefined || v === null ? 0 : typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : 3);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return 0;
  return compareValues(a, b);
}

export class FakeDb implements DbLike {
  /** collections: name → Map<_id, doc> */
  readonly collections = new Map<string, Map<string, FakeDoc>>();
  /** 设置后下一次数据库操作抛出该异常（用于模拟内部错误），随后自动清空 */
  failNext: Error | null = null;

  /** 与真实 SDK 一致：命令对象是不透明值，具体结构由 where() 的求值逻辑解释 */
  /** 与真实 SDK 一致：命令对象可链式调用 and/or（如 _.gte(a).and(_.lt(b))），结构对业务代码不透明 */
  readonly command = (() => {
    const makeCmd = (op: string, args: unknown[]): any => {
      const cmd: Record<string, unknown> = { __fakeCmd: true, op, args };
      // SDK 的 LogicCommand.and/or：以当前命令为第一个操作数生成新的逻辑命令
      cmd.and = (...expressions: unknown[]) => makeCmd('and', [cmd, ...flattenArgs(expressions)]);
      cmd.or = (...expressions: unknown[]) => makeCmd('or', [cmd, ...flattenArgs(expressions)]);
      return cmd;
    };
    // SDK：第一个参数为数组时视为操作数列表（_.or([{a:1},{b:2}])）
    const flattenArgs = (expressions: unknown[]): unknown[] =>
      Array.isArray(expressions[0]) ? (expressions[0] as unknown[]) : expressions;
    return {
      eq: (v: unknown) => makeCmd('eq', [v]),
      neq: (v: unknown) => makeCmd('neq', [v]),
      gt: (v: unknown) => makeCmd('gt', [v]),
      gte: (v: unknown) => makeCmd('gte', [v]),
      lt: (v: unknown) => makeCmd('lt', [v]),
      lte: (v: unknown) => makeCmd('lte', [v]),
      in: (v: unknown) => makeCmd('in', [v]),
      and: (...expressions: unknown[]) => makeCmd('and', flattenArgs(expressions)),
      or: (...expressions: unknown[]) => makeCmd('or', flattenArgs(expressions)),
    };
  })() as unknown as DbCommandLike;

  RegExp(options: { regexp: string; options?: string }): unknown {
    return { regexp: options.regexp, options: options.options || '' };
  }

  collection(name: string): DbCollectionLike {
    if (!this.collections.has(name)) this.collections.set(name, new Map());
    return new FakeCollection(this, name);
  }

  /** 测试辅助：直接读取某集合的全部文档 */
  dump(name: string): FakeDoc[] {
    return Array.from(this.collections.get(name)?.values() || []).map(clone);
  }

  maybeFail(api: string): void {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      err.message = `${api}:fail ${err.message}`;
      throw err;
    }
  }
}

class FakeQuery implements DbQueryLike {
  constructor(
    private readonly coll: FakeCollection,
    private readonly cond?: Record<string, unknown>,
    private readonly orders: Order[] = [],
    private readonly _skip = 0,
    private readonly _limit = 1000,
  ) {}

  where(condition: Record<string, unknown>): DbQueryLike {
    return new FakeQuery(this.coll, { ...(this.cond || {}), ...condition }, this.orders, this._skip, this._limit);
  }

  orderBy(field: string, order: 'asc' | 'desc'): DbQueryLike {
    return new FakeQuery(this.coll, this.cond, [...this.orders, [field, order]], this._skip, this._limit);
  }

  skip(n: number): DbQueryLike {
    return new FakeQuery(this.coll, this.cond, this.orders, n, this._limit);
  }

  limit(n: number): DbQueryLike {
    return new FakeQuery(this.coll, this.cond, this.orders, this._skip, n);
  }

  private filtered(): FakeDoc[] {
    const all = Array.from(this.coll.store().values());
    const cond = this.cond;
    return cond ? all.filter((d) => matchCond(d, cond)) : all;
  }

  private sorted(): FakeDoc[] {
    const arr = this.filtered().map((doc, i) => ({ doc, i }));
    arr.sort((a, b) => {
      for (const [field, dir] of this.orders) {
        const r = compareForSort(getPath(a.doc, field), getPath(b.doc, field));
        if (r !== 0) return dir === 'desc' ? -r : r;
      }
      return a.i - b.i;
    });
    return arr.map((x) => x.doc);
  }

  async get(): Promise<{ data: any[]; errMsg?: string }> {
    this.coll.db.maybeFail('collection.get');
    const data = this.sorted().slice(this._skip, this._skip + this._limit);
    return { data: data.map(clone), errMsg: 'collection.get:ok' };
  }

  async count(): Promise<{ total: number; errMsg?: string }> {
    this.coll.db.maybeFail('collection.count');
    return { total: this.filtered().length, errMsg: 'collection.count:ok' };
  }

  async update(options: { data: Record<string, unknown> }): Promise<{ stats: { updated: number }; errMsg?: string }> {
    this.coll.db.maybeFail('collection.update');
    const docs = this.filtered();
    docs.forEach((d) => applyUpdate(d, options.data || {}));
    return { stats: { updated: docs.length }, errMsg: 'collection.update:ok' };
  }

  async remove(): Promise<{ stats: { removed: number }; errMsg?: string }> {
    this.coll.db.maybeFail('collection.remove');
    const docs = this.filtered();
    docs.forEach((d) => this.coll.store().delete(String(d._id)));
    return { stats: { removed: docs.length }, errMsg: 'collection.remove:ok' };
  }
}

function applyUpdate(doc: FakeDoc, data: Record<string, unknown>): void {
  for (const key of Object.keys(data)) {
    const v = data[key];
    if (isCmd(v) && v.op === 'set') setPath(doc, key, v.args[0]);
    else setPath(doc, key, v);
  }
}

class FakeDocRef implements DbDocLike {
  constructor(private readonly coll: FakeCollection, private readonly id: string) {}

  private notFound(): Error {
    const err = new Error(`document.get:fail document with _id ${this.id} does not exist`) as Error & { errCode?: number };
    err.errCode = -1;
    return err;
  }

  async get(): Promise<{ data: any; errMsg?: string }> {
    this.coll.db.maybeFail('document.get');
    const doc = this.coll.store().get(this.id);
    if (!doc) throw this.notFound();
    return { data: clone(doc), errMsg: 'document.get:ok' };
  }

  async set(options: { data: Record<string, unknown> }): Promise<{ _id: string; stats: { updated: number; created: number }; errMsg?: string }> {
    this.coll.db.maybeFail('document.set');
    const existed = this.coll.store().has(this.id);
    this.coll.store().set(this.id, clone({ ...options.data, _id: this.id }));
    return { _id: this.id, stats: { updated: existed ? 1 : 0, created: existed ? 0 : 1 }, errMsg: 'document.set:ok' };
  }

  async update(options: { data: Record<string, unknown> }): Promise<{ stats: { updated: number }; errMsg?: string }> {
    this.coll.db.maybeFail('document.update');
    const doc = this.coll.store().get(this.id);
    if (!doc) return { stats: { updated: 0 }, errMsg: 'document.update:ok' };
    applyUpdate(doc, options.data || {});
    return { stats: { updated: 1 }, errMsg: 'document.update:ok' };
  }

  async remove(): Promise<{ stats: { removed: number }; errMsg?: string }> {
    this.coll.db.maybeFail('document.remove');
    return { stats: { removed: this.coll.store().delete(this.id) ? 1 : 0 }, errMsg: 'document.remove:ok' };
  }
}

export class FakeCollection implements DbCollectionLike {
  constructor(readonly db: FakeDb, readonly name: string) {}

  store(): Map<string, FakeDoc> {
    return this.db.collections.get(this.name) as Map<string, FakeDoc>;
  }

  doc(id: string | number): DbDocLike {
    return new FakeDocRef(this, String(id));
  }

  where(condition: Record<string, unknown>): DbQueryLike {
    return new FakeQuery(this, condition);
  }

  orderBy(field: string, order: 'asc' | 'desc'): DbQueryLike {
    return new FakeQuery(this, undefined, [[field, order]]);
  }

  skip(n: number): DbQueryLike {
    return new FakeQuery(this, undefined, [], n);
  }

  limit(n: number): DbQueryLike {
    return new FakeQuery(this, undefined, [], 0, n);
  }

  get(): Promise<{ data: any[]; errMsg?: string }> {
    return new FakeQuery(this).get();
  }

  count(): Promise<{ total: number; errMsg?: string }> {
    return new FakeQuery(this).count();
  }

  update(options: { data: Record<string, unknown> }): Promise<{ stats: { updated: number }; errMsg?: string }> {
    return new FakeQuery(this).update(options);
  }

  remove(): Promise<{ stats: { removed: number }; errMsg?: string }> {
    return new FakeQuery(this).remove();
  }

  async add(options: { data: Record<string, unknown> }): Promise<{ _id: string | number; errMsg?: string }> {
    this.db.maybeFail('collection.add');
    const data = options.data || {};
    const id = data._id !== undefined ? String(data._id) : genId();
    if (this.store().has(id)) {
      const err = new Error(
        `[DATABASE_REQUEST_FAILED] document with _id ${id} already exists (E11000 duplicate key error collection: ${this.name} index: _id_)`,
      ) as Error & { errCode?: number };
      err.errCode = -502001;
      throw err;
    }
    this.store().set(id, clone({ ...data, _id: id }));
    return { _id: id, errMsg: 'collection.add:ok' };
  }
}

export interface FakeLogEntry {
  level: string;
  payload: Record<string, unknown>;
}

export class FakeCloud implements CloudRuntime {
  readonly DYNAMIC_CURRENT_ENV = Symbol('DYNAMIC_CURRENT_ENV');
  readonly db = new FakeDb();
  readonly state: { openid?: string; env?: string } = { env: 'lumaland-test' };
  readonly initCalls: Array<{ env: symbol | string }> = [];
  readonly deletedFiles: string[] = [];
  readonly tempUrlRequests: string[][] = [];
  /** 这些 fileID 的 getTempFileURL 调用将失败（status != 0） */
  readonly tempUrlFailures = new Set<string>();
  readonly logs: FakeLogEntry[] = [];

  init(config: { env: symbol | string }): void {
    this.initCalls.push(config);
  }

  getWXContext(): WxContextLike {
    return { OPENID: this.state.openid, ENV: this.state.env, APPID: 'wx-appid-test' };
  }

  database(): DbLike {
    return this.db;
  }

  async deleteFile(options: { fileList: string[] }): Promise<{ fileList: Array<{ fileID: string; status: number; errMsg: string }>; errMsg?: string }> {
    this.deletedFiles.push(...options.fileList);
    return { fileList: options.fileList.map((fileID) => ({ fileID, status: 0, errMsg: 'deleteFile:ok' })), errMsg: 'deleteFile:ok' };
  }

  async getTempFileURL(options: {
    fileList: Array<string | { fileID: string; maxAge?: number }>;
  }): Promise<{ fileList: Array<{ fileID: string; tempFileURL: string; maxAge: number; status: number; errMsg: string }>; errMsg?: string }> {
    const ids = options.fileList.map((f) => (typeof f === 'string' ? f : f.fileID));
    this.tempUrlRequests.push(ids);
    return {
      fileList: ids.map((fileID) =>
        this.tempUrlFailures.has(fileID)
          ? { fileID, tempFileURL: '', maxAge: 0, status: -1, errMsg: 'getTempFileURL:fail' }
          : { fileID, tempFileURL: `https://tmp.example.com/${encodeURIComponent(fileID)}`, maxAge: 7200, status: 0, errMsg: 'getTempFileURL:ok' },
      ),
      errMsg: 'getTempFileURL:ok',
    };
  }

  logger(): DbLogger {
    const push = (level: string) => (payload: Record<string, unknown>) => this.logs.push({ level, payload });
    return { log: push('log'), info: push('info'), warn: push('warn'), error: push('error') };
  }
}
