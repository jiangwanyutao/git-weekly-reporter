import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { toast } from '@yusufceng1z/ding-react';
import {
  buildBackupFilename,
  computeBackupDataHash,
  createBackupPayload,
  parseAndValidateBackup,
  prepareRestoredState,
  selectAutoBackupsToDelete,
  shouldRunAutoBackup,
  type AutoBackupDecisionReason,
  type BackupEnvelope,
  type BackupKind,
  type BackupListItem,
  type PersistedPayload,
} from '@/lib/backup';
import { applyMcpSettings } from '@/lib/mcp-bridge';
import {
  APP_PERSIST_VERSION,
  APP_STORAGE_KEY,
  createDefaultSettings,
  migratePersistedAppState,
  useAppStore,
  type PersistedAppStateSlice,
} from '@/store';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface BackupFileMeta {
  filename: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface CreateBackupResult {
  meta: BackupFileMeta;
  envelope: BackupEnvelope;
  deletedFilenames: string[];
}

export interface AutoBackupRunResult {
  status: 'created' | 'skipped' | 'error';
  reason?: AutoBackupDecisionReason;
  filename?: string;
  deletedFilenames?: string[];
  error?: string;
}

export interface RestoreBackupResult {
  preRestoreFilename: string;
  restoredEnvelope: BackupEnvelope;
  restoredState: PersistedAppStateSlice;
}

function assertTauriRuntime(): void {
  if (!isTauri) {
    throw new Error('数据备份读写仅在桌面端应用内可用');
  }
}

// 从当前 store 读取完整持久化快照（保持与 zustand persist 的 { state, version } 结构一致）
export function buildCurrentPersistedPayload(): PersistedPayload {
  const s = useAppStore.getState();
  let version = APP_PERSIST_VERSION;
  try {
    const raw = window.localStorage.getItem(APP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.version === 'number' && Number.isInteger(parsed.version)) {
        version = parsed.version;
      }
    }
  } catch {
    // localStorage 版本读取异常时不阻断，沿用默认 version
  }
  return {
    state: {
      projects: s.projects,
      settings: s.settings,
      reports: s.reports,
      uiMode: s.uiMode,
      conversations: s.conversations,
      activeConversationId: s.activeConversationId,
    },
    version,
  };
}

export async function getBackupDir(): Promise<string> {
  assertTauriRuntime();
  return invoke<string>('backup_get_dir');
}

export async function listBackups(): Promise<BackupListItem[]> {
  assertTauriRuntime();
  return invoke<BackupListItem[]>('backup_list');
}

export async function readBackupRaw(filename: string): Promise<string> {
  assertTauriRuntime();
  return invoke<string>('backup_read', { filename });
}

export async function deleteBackup(filename: string): Promise<void> {
  assertTauriRuntime();
  await invoke<void>('backup_delete', { filename });
}

export async function openBackupDir(): Promise<void> {
  assertTauriRuntime();
  await invoke<void>('backup_open_dir');
}

// 创建一次备份（auto / manual / pre-restore）；auto 备份完成后自动按 retainCount 清理旧的 auto 备份
export async function createBackup(
  kind: BackupKind,
  options?: { runAutoCleanup?: boolean },
): Promise<CreateBackupResult> {
  assertTauriRuntime();
  const payload = buildCurrentPersistedPayload();
  const envelope = createBackupPayload(payload, {
    kind,
    appVersion: __APP_VERSION__,
  });
  const filename = buildBackupFilename(kind);
  const json = JSON.stringify(envelope, null, 2);
  const meta = await invoke<BackupFileMeta>('backup_write', { filename, content: json });

  const deletedFilenames: string[] = [];
  if (kind === 'auto' || options?.runAutoCleanup) {
    const retainCount = useAppStore.getState().settings.backup.retainCount;
    const all = await listBackups();
    const obsolete = selectAutoBackupsToDelete(all, retainCount, new Set([meta.filename]));
    for (const oldName of obsolete) {
      await deleteBackup(oldName);
      deletedFilenames.push(oldName);
    }
  }

  return { meta, envelope, deletedFilenames };
}

// 仅清理超出保留份数的旧自动备份（用户在设置页调小保留份数并保存时可调用）
export async function cleanupExcessAutoBackups(retainCount: number): Promise<string[]> {
  if (!isTauri) return [];
  const all = await listBackups();
  const obsolete = selectAutoBackupsToDelete(all, retainCount);
  const deleted: string[] = [];
  for (const filename of obsolete) {
    await deleteBackup(filename);
    deleted.push(filename);
  }
  return deleted;
}

// 串行化自动备份检查，避免启动与定时器重叠
let autoBackupInFlight: Promise<AutoBackupRunResult> | null = null;
let autoBackupErrorNotified = false;

export async function runAutoBackupCheck(options?: {
  notifyOnError?: boolean;
}): Promise<AutoBackupRunResult> {
  if (!isTauri) return { status: 'skipped', reason: 'disabled' };
  if (autoBackupInFlight) return autoBackupInFlight;

  const task = (async (): Promise<AutoBackupRunResult> => {
    try {
      const backupCfg = useAppStore.getState().settings.backup;
      if (!backupCfg || backupCfg.intervalHours <= 0) {
        return { status: 'skipped', reason: 'disabled' };
      }

      const entries = await listBackups();
      const validEntries = entries.filter((e) => !e.corrupted);
      const latestAuto = validEntries.find((e) => e.kind === 'auto') ?? null;
      const latestAny = validEntries[0] ?? null;

      const latestAutoTs = latestAuto
        ? Date.parse(latestAuto.createdAt ?? latestAuto.modifiedAt)
        : null;
      const latestAutoCreatedAtMs =
        latestAutoTs !== null && !Number.isNaN(latestAutoTs) ? latestAutoTs : null;

      const currentPayload = buildCurrentPersistedPayload();
      const currentDataHash = computeBackupDataHash(currentPayload);

      // 只有达到间隔（或还没有 auto 备份）时才读取最新备份计算内容 hash，减少无谓磁盘读取
      let latestBackupDataHash: string | null = null;
      const preCheck = shouldRunAutoBackup({
        intervalHours: backupCfg.intervalHours,
        latestAutoCreatedAtMs,
        latestBackupDataHash: null,
        currentDataHash,
      });

      if (!preCheck.shouldBackup) {
        return { status: 'skipped', reason: preCheck.reason };
      }

      if (latestAny) {
        const latestRaw = await readBackupRaw(latestAny.filename);
        const latestEnvelope = parseAndValidateBackup(latestRaw);
        latestBackupDataHash = computeBackupDataHash(latestEnvelope.data);
      }

      const decision = shouldRunAutoBackup({
        intervalHours: backupCfg.intervalHours,
        latestAutoCreatedAtMs,
        latestBackupDataHash,
        currentDataHash,
      });

      if (!decision.shouldBackup) {
        return { status: 'skipped', reason: decision.reason };
      }

      const created = await createBackup('auto', { runAutoCleanup: true });
      autoBackupErrorNotified = false;
      return {
        status: 'created',
        reason: decision.reason,
        filename: created.meta.filename,
        deletedFilenames: created.deletedFilenames,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[backup] 自动备份失败:', error);
      if (options?.notifyOnError && !autoBackupErrorNotified) {
        autoBackupErrorNotified = true;
        toast.error('自动备份失败', { description: message });
      }
      return { status: 'error', error: message };
    }
  })();

  autoBackupInFlight = task;
  try {
    return await task;
  } finally {
    autoBackupInFlight = null;
  }
}

// 从指定备份恢复：先校验目标备份并过迁移函数，再自动做 pre-restore 备份，最后原子替换 store 状态
export async function restoreFromBackup(filename: string): Promise<RestoreBackupResult> {
  assertTauriRuntime();
  const raw = await readBackupRaw(filename);
  const { envelope: restoredEnvelope, restoredState } = prepareRestoredState(raw, (persisted) =>
    migratePersistedAppState(
      persisted as Partial<PersistedAppStateSlice>,
      createDefaultSettings(),
    ),
  );

  // 恢复前先为当前数据创建一份 pre-restore 保护备份
  const safety = await createBackup('pre-restore');

  const prevMcp = useAppStore.getState().settings.mcp;
  useAppStore.getState().replacePersistedState(restoredState);

  // 如果恢复后 MCP 配置有变化，立即同步运行态
  if (JSON.stringify(prevMcp) !== JSON.stringify(restoredState.settings.mcp)) {
    void applyMcpSettings(restoredState.settings.mcp);
  }

  return {
    preRestoreFilename: safety.meta.filename,
    restoredEnvelope,
    restoredState,
  };
}

// 导出指定备份（或当前数据）到用户通过保存对话框选择的路径
export async function exportBackupToDialog(filename?: string): Promise<string | null> {
  assertTauriRuntime();
  let defaultName: string;
  let content: string;

  if (filename) {
    content = await readBackupRaw(filename);
    // 导出前确认备份未损坏
    parseAndValidateBackup(content);
    defaultName = filename;
  } else {
    const payload = buildCurrentPersistedPayload();
    const envelope = createBackupPayload(payload, {
      kind: 'manual',
      appVersion: __APP_VERSION__,
    });
    content = JSON.stringify(envelope, null, 2);
    defaultName = buildBackupFilename('manual');
  }

  const targetPath = await save({
    defaultPath: defaultName,
    filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
  });
  if (!targetPath) return null;

  await invoke<void>('backup_write_external', { path: targetPath, content });
  return targetPath;
}

// 导入外部备份文件：先完整校验，再作为 manual 备份放入 backups/ 目录，交由用户决定是否恢复
export async function importBackupFromPath(sourcePath: string): Promise<BackupFileMeta> {
  assertTauriRuntime();
  const raw = await invoke<string>('backup_read_external', { path: sourcePath });
  const envelope = parseAndValidateBackup(raw);
  // 放入本地备份列表时标记为 manual，确保不会被自动备份保留策略误删，同时保留原 createdAt 与全部 data
  const storedEnvelope: BackupEnvelope = {
    ...envelope,
    kind: 'manual',
  };
  const createdDate = new Date(storedEnvelope.createdAt);
  const filename = buildBackupFilename(
    'manual',
    Number.isNaN(createdDate.getTime()) ? new Date() : createdDate,
  );
  return invoke<BackupFileMeta>('backup_write', {
    filename,
    content: JSON.stringify(storedEnvelope, null, 2),
  });
}

export async function importBackupFromDialog(): Promise<BackupFileMeta | null> {
  assertTauriRuntime();
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
  });
  if (!selected) return null;
  const path = Array.isArray(selected) ? selected[0] : selected;
  if (!path) return null;
  return importBackupFromPath(path);
}
