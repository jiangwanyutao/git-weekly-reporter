import type { BackupIntervalHours, BackupSettings } from '../types/index.ts';

export const BACKUP_APP_ID = 'git-weekly-reporter';
export const BACKUP_SCHEMA_VERSION = 1;
export const DEFAULT_BACKUP_RETAIN_COUNT = 10;
export const MIN_BACKUP_RETAIN_COUNT = 1;
export const MAX_BACKUP_RETAIN_COUNT = 100;

export const VALID_BACKUP_INTERVALS: readonly BackupIntervalHours[] = [0, 6, 12, 24, 48, 168] as const;

export const BACKUP_INTERVAL_OPTIONS: readonly [BackupIntervalHours, string][] = [
  [0, '关闭'],
  [6, '每 6 小时'],
  [12, '每 12 小时'],
  [24, '每 24 小时'],
  [48, '每 48 小时'],
  [168, '每 7 天'],
] as const;

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  intervalHours: 24,
  retainCount: DEFAULT_BACKUP_RETAIN_COUNT,
};

export type BackupKind = 'auto' | 'manual' | 'pre-restore';

export interface PersistedPayload {
  state: Record<string, unknown>;
  version: number;
}

export interface BackupEnvelope {
  app: typeof BACKUP_APP_ID;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  kind: BackupKind;
  data: PersistedPayload;
}

export interface BackupListItem {
  filename: string;
  sizeBytes: number;
  modifiedAt: string;
  createdAt: string | null;
  kind: BackupKind | null;
  appVersion: string | null;
  schemaVersion: number | null;
  reportCount: number;
  conversationCount: number;
  corrupted: boolean;
  error: string | null;
}

export type AutoBackupDecisionReason =
  | 'disabled'
  | 'not-due'
  | 'unchanged'
  | 'no-auto-backup'
  | 'due';

export interface AutoBackupDecision {
  shouldBackup: boolean;
  reason: AutoBackupDecisionReason;
}

// 校验保留份数：1 到 100 之间的整数
export function validateBackupRetainCount(value: string | number): string | null {
  const raw = String(value).trim();
  const n = Number(raw);
  if (
    /^\d+$/.test(raw) &&
    Number.isInteger(n) &&
    n >= MIN_BACKUP_RETAIN_COUNT &&
    n <= MAX_BACKUP_RETAIN_COUNT
  ) {
    return null;
  }
  return `保留份数要填 ${MIN_BACKUP_RETAIN_COUNT} 到 ${MAX_BACKUP_RETAIN_COUNT} 之间的整数`;
}

// 迁移旧版配置：缺省或异常时补齐默认备份配置
export function migrateBackupSettings<T extends Record<string, any>>(raw: T): Record<string, any> {
  const src = raw.backup;
  if (!src || typeof src !== 'object') {
    return { ...raw, backup: { ...DEFAULT_BACKUP_SETTINGS } };
  }
  const intervalHours: BackupIntervalHours = VALID_BACKUP_INTERVALS.includes(src.intervalHours)
    ? src.intervalHours
    : DEFAULT_BACKUP_SETTINGS.intervalHours;
  const retainNum = Number(src.retainCount);
  const retainCount =
    Number.isInteger(retainNum) &&
    retainNum >= MIN_BACKUP_RETAIN_COUNT &&
    retainNum <= MAX_BACKUP_RETAIN_COUNT
      ? retainNum
      : DEFAULT_BACKUP_SETTINGS.retainCount;
  return {
    ...raw,
    backup: { intervalHours, retainCount },
  };
}

// 格式化间隔标签（用于侧栏元信息和下拉展示）
export function formatBackupIntervalLabel(hours: BackupIntervalHours): string {
  return BACKUP_INTERVAL_OPTIONS.find(([v]) => v === hours)?.[1] ?? `每 ${hours} 小时`;
}

export function backupKindLabel(kind: BackupKind | null): string {
  if (kind === 'auto') return '自动';
  if (kind === 'manual') return '手动';
  if (kind === 'pre-restore') return '恢复前';
  return '未知';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

// 生成带时间戳和种类的备份文件名（本地时间）
export function buildBackupFilename(kind: BackupKind, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `backup_${kind}_${stamp}.json`;
}

// 构造标准备份 JSON 信封
export function createBackupPayload(
  data: PersistedPayload,
  options: { kind: BackupKind; appVersion: string; createdAt?: string },
): BackupEnvelope {
  if (!data || typeof data !== 'object' || !data.state || typeof data.state !== 'object') {
    throw new Error('备份数据格式无效：缺少有效的 state');
  }
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: options.appVersion,
    createdAt: options.createdAt ?? new Date().toISOString(),
    kind: options.kind,
    data: {
      state: data.state,
      version: typeof data.version === 'number' ? data.version : 0,
    },
  };
}

// 规范化 JSON 序列化（按 key 排序），确保等价对象生成一致哈希
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

// 纯 JS SHA-256（同步执行，浏览器与 Node 单元测试结果完全一致）
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hi, false);
  view.setUint32(paddedLen - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

// 计算备份数据区（state + version）的稳定 SHA-256 哈希，用于判断数据是否变化
export function computeBackupDataHash(data: PersistedPayload): string {
  return sha256Hex(canonicalJson(data));
}

// 校验并解析备份 JSON，损坏、app 不匹配或 schemaVersion 过高时直接抛明确错误
export function parseAndValidateBackup(
  rawJson: string,
  maxSchemaVersion = BACKUP_SCHEMA_VERSION,
): BackupEnvelope {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('备份文件内容为空');
  }
  const cleanText = rawJson.replace(/^\uFEFF/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanText);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`备份文件已损坏，无法解析 JSON：${msg}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('备份文件格式无效：根节点必须是 JSON 对象');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== BACKUP_APP_ID) {
    throw new Error(
      `不是本应用的备份文件（期望 app="${BACKUP_APP_ID}"，实际为 ${JSON.stringify(obj.app ?? null)}）`,
    );
  }

  const schemaVersion = obj.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error('备份文件缺少有效的 schemaVersion 字段');
  }
  if (schemaVersion > maxSchemaVersion) {
    throw new Error(
      `备份文件版本（v${schemaVersion}）高于当前应用支持的版本（v${maxSchemaVersion}），请先升级应用后再恢复`,
    );
  }

  const kind = obj.kind;
  if (kind !== 'auto' && kind !== 'manual' && kind !== 'pre-restore') {
    throw new Error(`备份文件 kind 字段无效（收到 ${JSON.stringify(kind ?? null)}）`);
  }

  if (typeof obj.createdAt !== 'string' || !obj.createdAt.trim() || Number.isNaN(Date.parse(obj.createdAt))) {
    throw new Error('备份文件缺少有效的 createdAt 时间戳');
  }

  const appVersion = typeof obj.appVersion === 'string' && obj.appVersion.trim() ? obj.appVersion : 'unknown';

  const data = obj.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('备份文件缺少有效的 data 对象');
  }
  const dataObj = data as Record<string, unknown>;
  if (!dataObj.state || typeof dataObj.state !== 'object' || Array.isArray(dataObj.state)) {
    throw new Error('备份文件缺少有效的 data.state 数据');
  }
  if (dataObj.version !== undefined && (typeof dataObj.version !== 'number' || !Number.isInteger(dataObj.version))) {
    throw new Error('备份文件 data.version 字段无效');
  }

  return {
    app: BACKUP_APP_ID,
    schemaVersion,
    appVersion,
    createdAt: obj.createdAt,
    kind,
    data: {
      state: dataObj.state as Record<string, unknown>,
      version: typeof dataObj.version === 'number' ? dataObj.version : 0,
    },
  };
}

// 判断此刻是否需要执行自动备份（按间隔、关闭状态、以及与最新备份的内容哈希）
export function shouldRunAutoBackup(params: {
  intervalHours: number;
  latestAutoCreatedAtMs: number | null;
  latestBackupDataHash: string | null;
  currentDataHash: string;
  nowMs?: number;
}): AutoBackupDecision {
  const {
    intervalHours,
    latestAutoCreatedAtMs,
    latestBackupDataHash,
    currentDataHash,
    nowMs = Date.now(),
  } = params;

  if (!Number.isFinite(intervalHours) || intervalHours <= 0) {
    return { shouldBackup: false, reason: 'disabled' };
  }

  const intervalMs = intervalHours * 3600 * 1000;
  if (latestAutoCreatedAtMs !== null && nowMs - latestAutoCreatedAtMs < intervalMs) {
    return { shouldBackup: false, reason: 'not-due' };
  }

  if (latestBackupDataHash !== null && latestBackupDataHash === currentDataHash) {
    return { shouldBackup: false, reason: 'unchanged' };
  }

  return {
    shouldBackup: true,
    reason: latestAutoCreatedAtMs === null ? 'no-auto-backup' : 'due',
  };
}

// 计算超出保留份数后需要清理的旧自动备份：
// 1. 只删除 kind === 'auto' 的备份，manual 与 pre-restore 永不自动删除；
// 2. 最新一份 auto 备份和 protectedFilenames（如刚生成的备份）永不被删。
export function selectAutoBackupsToDelete(
  backups: ReadonlyArray<Pick<BackupListItem, 'filename' | 'kind' | 'createdAt' | 'modifiedAt'>>,
  retainCount: number,
  protectedFilenames: ReadonlySet<string> = new Set(),
): string[] {
  const effectiveRetain = Math.max(1, Math.floor(retainCount));
  const autoBackups = backups
    .filter((b) => b.kind === 'auto')
    .slice()
    .sort((a, b) => {
      const ta = a.createdAt ?? a.modifiedAt;
      const tb = b.createdAt ?? b.modifiedAt;
      return ta.localeCompare(tb) || a.filename.localeCompare(b.filename);
    });

  if (autoBackups.length <= effectiveRetain) {
    return [];
  }

  const newestFilename = autoBackups[autoBackups.length - 1]?.filename;
  const toDelete: string[] = [];
  let remaining = autoBackups.length;

  for (const item of autoBackups) {
    if (remaining <= effectiveRetain) break;
    if (item.filename === newestFilename || protectedFilenames.has(item.filename)) {
      continue;
    }
    toDelete.push(item.filename);
    remaining -= 1;
  }

  return toDelete;
}

// 解析备份并通过 store 现有迁移函数还原应用状态（任一步失败即抛错，不修改调用方状态）
export function prepareRestoredState<T>(
  rawJson: string,
  migrateState: (persistedState: Record<string, unknown>) => T,
  maxSchemaVersion = BACKUP_SCHEMA_VERSION,
): { envelope: BackupEnvelope; restoredState: T } {
  const envelope = parseAndValidateBackup(rawJson, maxSchemaVersion);
  const restoredState = migrateState(envelope.data.state);
  return { envelope, restoredState };
}
