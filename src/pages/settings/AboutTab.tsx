import {
  DownloadIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
} from '@animateicons/react/lucide';
import dayjs from 'dayjs';
import { cn } from '@/lib/utils';
import {
  ResultBanner,
  SETTINGS_BTN,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SettingsChip,
  type UpdateViewState,
} from './shared';

interface Props {
  version: string;
  updateState: UpdateViewState;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onRelaunch: () => void;
  onGoToProxy: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** idx).toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

export function AboutTab({
  version,
  updateState,
  onCheckUpdate,
  onInstallUpdate,
  onRelaunch,
  onGoToProxy,
}: Props) {
  const displayVersion = version || __APP_VERSION__;
  const busy = updateState.state === 'checking' || updateState.state === 'downloading';
  const foundVersion = updateState.found?.update.version;
  const foundDate = updateState.found?.update.date
    ? dayjs(updateState.found.update.date).isValid()
      ? dayjs(updateState.found.update.date).format('YYYY-MM-DD')
      : updateState.found.update.date
    : '';
  const releaseNotes = (updateState.found?.update.body || '')
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);

  return (
    <div className="flex max-w-[820px] flex-col gap-4">
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="flex items-center gap-4">
          <img
            src="/logo.png"
            alt="AI周报"
            draggable={false}
            className="h-14 w-14 shrink-0 rounded-[15px]"
          />
          <div className="min-w-0 flex-1">
            <b className="block text-lg font-semibold text-[var(--sp-ink)]">AI周报</b>
            <small className="text-[13px] text-[var(--sp-ink-3)]">
              当前版本 v{displayVersion} · Git Weekly Reporter
            </small>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCheckUpdate}
            className={SETTINGS_BTN}
          >
            {updateState.state === 'checking' ? (
              <LoaderCircleIcon size={15} className="animate-spin" />
            ) : (
              <RefreshCwIcon size={15} />
            )}
            检查更新
          </button>
        </div>

        {updateState.state === 'idle' && (
          <div className="mt-3.5 text-xs text-[var(--sp-ink-3)]">
            {updateState.checkedAt
              ? `上次检查：${updateState.checkedAt}`
              : '客户端会从 GitHub Release 检测最新版本'}
          </div>
        )}

        {updateState.state === 'checking' && (
          <ResultBanner result={{ state: 'run', title: '正在检查更新…' }} />
        )}

        {updateState.state === 'latest' && (
          <ResultBanner
            result={{
              state: 'ok',
              title: `已是最新版本 v${displayVersion}`,
              desc: updateState.checkedAt ? `检查于 ${updateState.checkedAt}` : '刚刚检查',
            }}
          />
        )}

        {updateState.state === 'error' && (
          <ResultBanner
            result={{
              state: 'bad',
              title: `检查失败：${updateState.error || '无法连接更新服务'}`,
              desc: '开启了代理的话，先到「网络代理」测试代理是否可用',
            }}
            action={
              <button
                type="button"
                onClick={onGoToProxy}
                className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)}
              >
                去网络代理
              </button>
            }
          />
        )}

        {updateState.state === 'available' && updateState.found && (
          <div className="mt-3.5 rounded-[14px] border border-[var(--sp-line)] bg-[var(--sp-surface-2)] p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <SettingsChip tone="pri">新版本</SettingsChip>
              <b className="text-[15px] font-semibold text-[var(--sp-ink)]">v{foundVersion}</b>
              {foundDate && <span className="text-xs text-[var(--sp-ink-3)]">{foundDate} 发布</span>}
              <button
                type="button"
                onClick={onInstallUpdate}
                className={cn(SETTINGS_BTN_PRIMARY, SETTINGS_BTN_SM, 'ml-auto')}
              >
                <DownloadIcon size={13} />
                下载并安装
              </button>
            </div>
            {releaseNotes.length > 0 && (
              <ul className="ml-[18px] mt-2.5 flex list-disc flex-col gap-1 text-[13px] text-[var(--sp-ink-2)]">
                {releaseNotes.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {updateState.state === 'downloading' && (
          <div className="mt-3.5">
            <div className="flex items-center justify-between text-[13px]">
              <b className="font-semibold text-[var(--sp-ink)]">
                正在下载 v{foundVersion || ''}
              </b>
              <span className="text-xs tabular-nums text-[var(--sp-ink-3)]">
                {updateState.progress}%
                {updateState.totalSize > 0
                  ? ` · ${formatBytes(updateState.downloadedSize)} / ${formatBytes(updateState.totalSize)}`
                  : updateState.downloadedSize > 0
                    ? ` · ${formatBytes(updateState.downloadedSize)}`
                    : ''}
              </span>
            </div>
            <div className="mt-2.5 h-2 overflow-hidden rounded bg-[var(--sp-sunken)]">
              <div
                style={{ width: `${Math.min(100, Math.max(0, updateState.progress))}%` }}
                className="h-full rounded bg-[var(--sp-primary)] transition-[width] duration-200"
              />
            </div>
          </div>
        )}

        {updateState.state === 'ready' && (
          <ResultBanner
            result={{
              state: 'ok',
              title: `v${foundVersion || ''} 已下载完成`,
              desc: '重启应用后生效',
            }}
            action={
              <button
                type="button"
                onClick={onRelaunch}
                className={cn(SETTINGS_BTN_PRIMARY, SETTINGS_BTN_SM)}
              >
                立即重启
              </button>
            }
          />
        )}
      </section>
    </div>
  );
}
