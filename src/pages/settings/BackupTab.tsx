import { useCallback, useEffect, useState, type RefObject } from 'react';
import {
  ArchiveIcon,
  CircleAlertIcon,
  CopyIcon,
  DatabaseBackupIcon,
  DownloadIcon,
  FolderOpenIcon,
  InfoIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  TrashIcon,
  TriangleAlertIcon,
  UploadIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import {
  BACKUP_INTERVAL_OPTIONS,
  backupKindLabel,
  formatBytes,
  validateBackupRetainCount,
  type BackupListItem,
} from '@/lib/backup';
import {
  createBackup,
  deleteBackup,
  exportBackupToDialog,
  getBackupDir,
  importBackupFromDialog,
  listBackups,
  openBackupDir,
  restoreFromBackup,
} from '@/lib/backup-service';
import { Select } from '@/components/ui/mellow';
import { cn } from '@/lib/utils';
import type { BackupIntervalHours, BackupSettings } from '@/types';
import {
  ConfirmDialog,
  SETTINGS_BTN,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
  SettingsChip,
  tileToneStyle,
} from './shared';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function formatBackupTime(iso: string | null): string {
  if (!iso) return '未知时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function kindChipTone(kind: BackupListItem['kind']): 'default' | 'pri' | 'warn' {
  if (kind === 'manual') return 'pri';
  if (kind === 'pre-restore') return 'warn';
  return 'default';
}

interface Props {
  draftBackup: BackupSettings;
  retainText: string;
  isDirty: boolean;
  retainInputRef: RefObject<HTMLInputElement | null>;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  listRefreshKey: number;
  actionSignal: { type: 'backup-now' | 'import'; seq: number } | null;
  onIntervalChange: (intervalHours: BackupIntervalHours) => void;
  onRetainChange: (text: string) => void;
}

export function BackupTab({
  draftBackup,
  retainText,
  isDirty,
  retainInputRef,
  busy,
  onBusyChange,
  listRefreshKey,
  actionSignal,
  onIntervalChange,
  onRetainChange,
}: Props) {
  const [backupDir, setBackupDir] = useState('');
  const [backups, setBackups] = useState<BackupListItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [pendingRestore, setPendingRestore] = useState<BackupListItem | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BackupListItem | null>(null);
  // undefined = 弹窗关闭；null = 导出当前数据；string = 导出指定备份文件名
  const [pendingExportTarget, setPendingExportTarget] = useState<string | null | undefined>(undefined);

  const loadDirAndList = useCallback(async () => {
    if (!isTauri) return;
    setLoadingList(true);
    setListError(null);
    try {
      const [dir, items] = await Promise.all([getBackupDir(), listBackups()]);
      setBackupDir(dir);
      setBackups(items);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 读取备份列表失败:', error);
      setListError(msg);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadDirAndList();
  }, [loadDirAndList, listRefreshKey]);

  const handleBackupNow = useCallback(async () => {
    if (!isTauri) {
      toast.error('无法备份', { description: '仅桌面端应用支持本地文件备份' });
      return;
    }
    onBusyChange(true);
    try {
      const res = await createBackup('manual');
      await loadDirAndList();
      toast.success('备份已创建', { description: res.meta.filename });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 手动备份失败:', error);
      toast.error('备份失败', { description: msg });
    } finally {
      onBusyChange(false);
    }
  }, [loadDirAndList, onBusyChange]);

  const handleImport = useCallback(async () => {
    if (!isTauri) {
      toast.error('无法导入', { description: '仅桌面端应用支持导入备份文件' });
      return;
    }
    onBusyChange(true);
    try {
      const meta = await importBackupFromDialog();
      if (!meta) return;
      await loadDirAndList();
      toast.success('已导入到备份列表', {
        description: `${meta.filename}，确认无误后可点击「恢复」应用`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 导入备份失败:', error);
      toast.error('导入备份失败', { description: msg });
    } finally {
      onBusyChange(false);
    }
  }, [loadDirAndList, onBusyChange]);

  // 响应页头按钮（立即备份 / 导入备份）
  useEffect(() => {
    if (!actionSignal) return;
    if (actionSignal.type === 'backup-now') {
      void handleBackupNow();
    } else if (actionSignal.type === 'import') {
      void handleImport();
    }
  }, [actionSignal, handleBackupNow, handleImport]);

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    const target = pendingRestore;
    onBusyChange(true);
    try {
      const res = await restoreFromBackup(target.filename);
      await loadDirAndList();
      toast.success('已从备份恢复', {
        description: `恢复前已自动保存保护备份 ${res.preRestoreFilename}`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 恢复备份失败:', error);
      toast.error('恢复失败', { description: msg });
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    onBusyChange(true);
    try {
      await deleteBackup(target.filename);
      await loadDirAndList();
      toast.success('已删除备份', { description: target.filename });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 删除备份失败:', error);
      toast.error('删除备份失败', { description: msg });
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmExport = async () => {
    if (pendingExportTarget === undefined) return;
    const filename = pendingExportTarget ?? undefined;
    onBusyChange(true);
    try {
      const savedPath = await exportBackupToDialog(filename);
      if (!savedPath) return;
      toast.success('已导出备份文件', { description: savedPath });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 导出备份失败:', error);
      toast.error('导出失败', { description: msg });
    } finally {
      onBusyChange(false);
    }
  };

  const handleCopyDir = () => {
    if (!backupDir) return;
    navigator.clipboard.writeText(backupDir).then(
      () => toast.success('已复制 备份目录路径'),
      () => toast.error('复制失败', { description: '没有允许读写剪贴板' }),
    );
  };

  const handleOpenDir = async () => {
    try {
      await openBackupDir();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('[backup] 打开备份目录失败:', error);
      toast.error('打开目录失败', { description: msg });
    }
  };

  const retainErr = validateBackupRetainCount(retainText);

  return (
    <div className="flex max-w-[820px] flex-col gap-4" data-backup-tab>
      {/* 卡片 1：自动备份策略 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(4)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <DatabaseBackupIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">自动备份</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              应用启动时检查一次，之后每小时检查一次；数据无变化时自动跳过
            </small>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="backup-interval-select" className="text-[13px] font-medium text-[var(--sp-ink)]">
              自动备份间隔
            </label>
            <Select
              id="backup-interval-select"
              size="lg"
              aria-label="自动备份间隔"
              triggerDataAttrs={{ 'data-backup-interval-select': '' }}
              value={String(draftBackup.intervalHours)}
              onValueChange={(value) => onIntervalChange(Number(value) as BackupIntervalHours)}
              options={BACKUP_INTERVAL_OPTIONS.map(([value, label]) => ({
                value: String(value),
                label,
              }))}
            />
            <span className="text-xs text-[var(--sp-ink-3)]">
              {draftBackup.intervalHours === 0
                ? '已关闭自动备份，仍可随时手动备份'
                : '当最新自动备份超过间隔且数据有变化时自动创建'}
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="backup-retain-input" className="text-[13px] font-medium text-[var(--sp-ink)]">
              自动备份保留份数
            </label>
            <input
              ref={retainInputRef}
              id="backup-retain-input"
              data-backup-retain-input
              inputMode="numeric"
              spellCheck={false}
              value={retainText}
              onChange={(e) => onRetainChange(e.target.value)}
              className={cn(SETTINGS_INPUT, 'font-mono text-xs', retainErr && SETTINGS_INPUT_ERR)}
            />
            {retainErr ? (
              <span
                data-backup-retain-error
                role="alert"
                className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]"
              >
                <CircleAlertIcon size={14} className="shrink-0" />
                {retainErr}
              </span>
            ) : (
              <span className="text-xs text-[var(--sp-ink-3)]">
                超出后仅清理最旧的自动备份；手动与恢复前备份不受限制
              </span>
            )}
          </div>
        </div>

        {isDirty && (
          <div className="mt-3 flex items-start gap-2 rounded-[10px] bg-[var(--sp-warn-soft)] px-3 py-2.5 text-xs text-[var(--sp-warn)]">
            <InfoIcon size={14} className="mt-0.5 shrink-0" />
            <span>点击底部「保存配置」后立即生效。</span>
          </div>
        )}
      </section>

      {/* 卡片 2：备份目录与操作 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(1)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <FolderOpenIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">备份目录与迁移</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              备份包含项目配置、周报、对话记录以及 API Key / 令牌，仅保存在本机应用数据目录
            </small>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            readOnly
            aria-label="备份目录路径"
            data-backup-dir-input
            value={backupDir || (isTauri ? '读取中…' : '仅桌面端可用')}
            className={cn(SETTINGS_INPUT, 'flex-1 font-mono text-xs')}
          />
          <button
            type="button"
            disabled={!backupDir}
            onClick={handleCopyDir}
            className={cn(SETTINGS_BTN, 'h-9 shrink-0')}
          >
            <CopyIcon size={14} />
            复制
          </button>
          <button
            type="button"
            disabled={!isTauri}
            onClick={() => void handleOpenDir()}
            className={cn(SETTINGS_BTN, 'h-9 shrink-0')}
          >
            <FolderOpenIcon size={14} />
            打开目录
          </button>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-backup-now-btn
            disabled={busy || !isTauri}
            onClick={() => void handleBackupNow()}
            className={SETTINGS_BTN_PRIMARY}
          >
            {busy ? <LoaderCircleIcon size={14} className="animate-spin" /> : <DatabaseBackupIcon size={14} />}
            立即备份
          </button>
          <button
            type="button"
            data-backup-import-btn
            disabled={busy || !isTauri}
            onClick={() => void handleImport()}
            className={SETTINGS_BTN}
          >
            <UploadIcon size={14} />
            导入备份文件
          </button>
          <button
            type="button"
            data-backup-export-current-btn
            disabled={busy || !isTauri}
            onClick={() => setPendingExportTarget(null)}
            className={SETTINGS_BTN}
          >
            <DownloadIcon size={14} />
            导出当前数据
          </button>
        </div>
      </section>

      {/* 卡片 3：备份列表 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(5)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <ArchiveIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">备份列表</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              恢复前会自动创建一份「恢复前」保护备份，避免误覆盖现有数据
            </small>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span data-backup-count-chip>
              <SettingsChip>共 {backups.length} 份</SettingsChip>
            </span>
            <button
              type="button"
              disabled={loadingList || !isTauri}
              onClick={() => void loadDirAndList()}
              aria-label="刷新备份列表"
              className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)}
            >
              <RefreshCwIcon size={13} className={loadingList ? 'animate-spin' : undefined} />
              刷新
            </button>
          </div>
        </div>

        {listError && (
          <div
            role="alert"
            className="mb-3 flex items-start gap-2 rounded-[10px] bg-[var(--sp-bad-soft)] px-3 py-2.5 text-xs text-[var(--sp-bad)]"
          >
            <TriangleAlertIcon size={14} className="mt-0.5 shrink-0" />
            <span>{listError}</span>
          </div>
        )}

        {loadingList && backups.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--sp-ink-3)]">正在加载备份列表…</div>
        ) : backups.length === 0 ? (
          <div className="rounded-[11px] border border-dashed border-[var(--sp-line-2)] py-8 text-center text-[13px] text-[var(--sp-ink-3)]">
            还没有备份记录，点击上方「立即备份」即可创建第一份备份
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--sp-line)]" data-backup-list>
            {backups.map((item) => (
              <div
                key={item.filename}
                data-backup-row={item.filename}
                data-backup-kind={item.kind ?? 'unknown'}
                className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="text-[13px] font-medium tabular-nums text-[var(--sp-ink)]">
                      {formatBackupTime(item.createdAt ?? item.modifiedAt)}
                    </b>
                    {item.corrupted ? (
                      <SettingsChip tone="bad">已损坏</SettingsChip>
                    ) : (
                      <SettingsChip tone={kindChipTone(item.kind)}>
                        {backupKindLabel(item.kind)}
                      </SettingsChip>
                    )}
                    <span className="text-xs tabular-nums text-[var(--sp-ink-3)]">
                      {formatBytes(item.sizeBytes)}
                    </span>
                    {!item.corrupted && (
                      <>
                        <span className="text-xs text-[var(--sp-ink-3)]">
                          周报 {item.reportCount} 份
                        </span>
                        <span className="text-xs text-[var(--sp-ink-3)]">
                          对话 {item.conversationCount} 个
                        </span>
                      </>
                    )}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11.5px] text-[var(--sp-ink-3)]">
                    {item.filename}
                    {item.error ? ` · ${item.error}` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-backup-restore-btn={item.filename}
                    disabled={busy || item.corrupted}
                    onClick={() => setPendingRestore(item)}
                    className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)}
                  >
                    <RotateCcwIcon size={13} />
                    恢复
                  </button>
                  <button
                    type="button"
                    data-backup-export-btn={item.filename}
                    disabled={busy || item.corrupted}
                    onClick={() => setPendingExportTarget(item.filename)}
                    className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)}
                  >
                    <DownloadIcon size={13} />
                    导出
                  </button>
                  <button
                    type="button"
                    data-backup-delete-btn={item.filename}
                    disabled={busy}
                    aria-label={`删除 ${item.filename}`}
                    onClick={() => setPendingDelete(item)}
                    className={cn(
                      SETTINGS_BTN,
                      SETTINGS_BTN_SM,
                      'px-2 text-[var(--sp-bad)] hover:border-[var(--sp-bad)] hover:bg-[var(--sp-bad-soft)]',
                    )}
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 恢复确认弹窗 */}
      <ConfirmDialog
        open={Boolean(pendingRestore)}
        title="从备份恢复数据？"
        description={
          pendingRestore
            ? `将恢复「${formatBackupTime(pendingRestore.createdAt ?? pendingRestore.modifiedAt)}」的备份（${pendingRestore.reportCount} 份周报、${pendingRestore.conversationCount} 个对话）。恢复前会先为当前数据自动创建一份「恢复前」备份，恢复后立即生效。`
            : ''
        }
        confirmLabel="确认恢复"
        danger={false}
        onOpenChange={(open) => !open && setPendingRestore(null)}
        onConfirm={() => void handleConfirmRestore()}
      />

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除这份备份？"
        description={
          pendingDelete
            ? `确定永久删除备份文件「${pendingDelete.filename}」？删除后无法恢复。`
            : ''
        }
        confirmLabel="删除备份"
        danger
        onOpenChange={(open) => !open && setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {/* 导出敏感密钥提醒弹窗 */}
      <ConfirmDialog
        open={pendingExportTarget !== undefined}
        title="导出包含敏感密钥"
        description="导出文件包含 API Key 等密钥，请妥善保管。"
        confirmLabel="继续导出"
        danger={false}
        onOpenChange={(open) => !open && setPendingExportTarget(undefined)}
        onConfirm={() => void handleConfirmExport()}
      />
    </div>
  );
}
