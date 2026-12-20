import type { CSSProperties, ReactNode } from 'react';
import {
  CircleCheckIcon,
  CircleXIcon,
  LoaderCircleIcon,
} from '@animateicons/react/lucide';
import { buildEndpoint } from '@/lib/provider-protocol';
import { resolveProviderAddress } from '@/lib/provider-config';
import type { AppSettings, ModelProvider } from '@/types';
import type { FoundUpdate } from '@/lib/updater';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export type SettingsTabId =
  | 'projects'
  | 'models'
  | 'prompts'
  | 'auto'
  | 'notion'
  | 'proxy'
  | 'mcp'
  | 'backup'
  | 'general'
  | 'about';

export interface ProviderTestResult {
  configKey: string;
  state: 'run' | 'ok' | 'bad';
  ms?: number;
  message: string;
  endpoint?: string;
}

export interface SimpleTestResult {
  state: 'run' | 'ok' | 'bad';
  title: string;
  desc?: string;
}

export interface UpdateViewState {
  state: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error';
  found: FoundUpdate | null;
  progress: number;
  downloadedSize: number;
  totalSize: number;
  error: string | null;
  checkedAt: string | null;
}

export const THINKING_PROTOCOLS = ['glm', 'openai', 'minimax'];

export const SETTINGS_BTN =
  'inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[var(--sp-line-2)] bg-[var(--sp-surface)] px-3.5 text-[13px] font-medium text-[var(--sp-ink)] transition-colors hover:border-[var(--sp-primary)] hover:bg-[var(--sp-surface-2)] disabled:cursor-not-allowed disabled:opacity-50';

export const SETTINGS_BTN_PRIMARY =
  'inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[var(--sp-primary)] bg-[var(--sp-primary)] px-3.5 text-[13px] font-medium text-[var(--sp-on-primary)] transition-colors hover:bg-[var(--sp-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50';

export const SETTINGS_BTN_DANGER =
  'inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[color-mix(in_srgb,var(--sp-bad)_35%,transparent)] bg-[var(--sp-surface)] px-3.5 text-[13px] font-medium text-[var(--sp-bad)] transition-colors hover:border-[var(--sp-bad)] hover:bg-[var(--sp-bad-soft)] disabled:cursor-not-allowed disabled:opacity-50';

export const SETTINGS_BTN_GHOST =
  'inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-transparent bg-transparent px-3.5 text-[13px] font-medium text-[var(--sp-ink-2)] transition-colors hover:bg-[var(--sp-sunken)] hover:text-[var(--sp-ink)] disabled:cursor-not-allowed disabled:opacity-50';

export const SETTINGS_BTN_SM = 'h-7 rounded-[8px] px-2.5 text-xs';

export const SETTINGS_INPUT =
  'h-9 w-full rounded-[9px] border border-[var(--sp-line-2)] bg-[var(--sp-surface)] px-3 text-[13px] text-[var(--sp-ink)] outline-none transition-[border-color,box-shadow] placeholder:text-[var(--sp-ink-3)] hover:border-[var(--sp-primary)] focus:border-[var(--sp-primary)] focus:shadow-[var(--sp-ring)] disabled:cursor-not-allowed disabled:bg-[var(--sp-sunken)] disabled:text-[var(--sp-ink-3)]';

export const SETTINGS_INPUT_ERR =
  'border-[var(--sp-bad)] hover:border-[var(--sp-bad)] focus:border-[var(--sp-bad)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--sp-bad)_25%,transparent)]';

export const SETTINGS_CARD =
  'rounded-[14px] border border-[var(--sp-line)] bg-[var(--sp-surface)] shadow-[var(--sp-shadow)]';

export const SETTINGS_DIALOG_CONTENT =
  'rounded-[16px] border-[var(--sp-line)] bg-[var(--sp-surface)] text-[var(--sp-ink)] shadow-[var(--sp-shadow-lg)]';

// 取名称首字用于彩色图块：英文取前两位，中文取首字
export function tileInitial(name: string): string {
  const s = name.trim();
  if (!s) return '?';
  return /^[A-Za-z]/.test(s) ? s.slice(0, 2) : s.slice(0, 1);
}

// 根据字符串稳定映射到 0-5 色调索引
export function toneIndex(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 6;
}

export function tileToneStyle(tone: number): CSSProperties {
  const idx = ((tone % 6) + 6) % 6;
  return {
    backgroundColor: `var(--sp-t${idx}b)`,
    color: `var(--sp-t${idx}f)`,
  };
}

export function providerTestKey(provider: ModelProvider, proxyUrl?: string): string {
  return JSON.stringify([provider, proxyUrl]);
}

// 脱敏报错中的 API Key、URL 认证和查询参数
export function safeProviderMessage(message: string, provider: ModelProvider, proxyUrl?: string): string {
  const secrets = [provider.apiKey.trim()];
  for (const address of [provider.baseUrl, proxyUrl]) {
    try {
      const url = new URL(address || '');
      secrets.push(url.username, url.password, ...url.searchParams.values());
    } catch {
      // 不完整的地址没有可解析的认证或查询参数
    }
  }
  let safe = message.replace(/https?:\/\/[^\s<>"']+/gi, (address) => {
    try {
      const url = new URL(address);
      return `${url.origin}${url.pathname}${url.search ? '?[已隐藏]' : ''}`;
    } catch {
      return '[地址已隐藏]';
    }
  });
  for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) {
    safe = safe.split(secret).join('[已隐藏]').split(encodeURIComponent(secret)).join('[已隐藏]');
  }
  return safe;
}

// 计算实际请求地址预览（查询参数隐藏，Gemini 缺模型名时用占位提示）
export function providerEndpointPreview(provider: ModelProvider): string {
  const rawBase = provider.baseUrl.trim();
  if (!rawBase) return '';
  try {
    const resolved = resolveProviderAddress(provider);
    if (provider.protocol === 'gemini' && resolved.endpointMode === 'base' && !provider.model.trim()) {
      const url = new URL(resolved.baseUrl);
      const existing = url.pathname.replace(/\/+$/, '');
      return `${url.origin}${existing}/models/{模型名}:generateContent`;
    }
    const url = new URL(buildEndpoint(provider));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
      return '';
    }
    return `${url.origin}${url.pathname}`;
  } catch {
    return '';
  }
}

// 实时校验 JSON 对象输入
export function jsonObjectError(text: string | undefined): string {
  if (!text?.trim()) return '';
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? '' : '需要是一个 JSON 对象';
  } catch (error) {
    return `JSON 格式不对：${error instanceof Error ? error.message : String(error)}`;
  }
}

// 计算各设置分区的未保存状态
export function computeDirtySections(local: AppSettings, saved: AppSettings): Record<SettingsTabId, boolean> {
  return {
    projects: local.authorName !== saved.authorName,
    models:
      local.activeProviderId !== saved.activeProviderId ||
      (local.visionProviderId ?? '') !== (saved.visionProviderId ?? '') ||
      (local.visionModel ?? '') !== (saved.visionModel ?? '') ||
      JSON.stringify(local.providers) !== JSON.stringify(saved.providers),
    prompts:
      local.promptTemplateId !== saved.promptTemplateId ||
      local.promptTemplate !== saved.promptTemplate ||
      JSON.stringify(local.customTemplates ?? []) !== JSON.stringify(saved.customTemplates ?? []),
    auto:
      local.autoGenerate !== saved.autoGenerate ||
      local.autoGenerateDay !== saved.autoGenerateDay ||
      local.autoGenerateTime !== saved.autoGenerateTime,
    notion:
      local.notionApiKey !== saved.notionApiKey ||
      local.notionParentPageId !== saved.notionParentPageId ||
      local.notionSyncMode !== saved.notionSyncMode ||
      local.notionContentMode !== saved.notionContentMode ||
      local.notionAutoSync !== saved.notionAutoSync,
    proxy: local.proxyEnabled !== saved.proxyEnabled || local.proxyUrl !== saved.proxyUrl,
    mcp: JSON.stringify(local.mcp) !== JSON.stringify(saved.mcp),
    backup: JSON.stringify(local.backup) !== JSON.stringify(saved.backup),
    general: local.theme !== saved.theme || local.defaultMode !== saved.defaultMode,
    about: false,
  };
}

export function SettingsSwitch({
  checked,
  onCheckedChange,
  ariaLabel,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onCheckedChange(!checked);
      }}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-[10px] transition-colors focus-visible:outline-none focus-visible:shadow-[var(--sp-ring)] disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-[var(--sp-primary)]' : 'bg-[var(--sp-line-2)]',
      )}
    >
      <span
        className={cn(
          'pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-[0_1px_2px_rgb(20_10_80/0.3)] transition-transform',
          checked && 'translate-x-4',
        )}
      />
    </button>
  );
}

export function SettingsChip({
  tone = 'default',
  className,
  children,
}: {
  tone?: 'default' | 'pri' | 'solid' | 'ok' | 'bad' | 'warn';
  className?: string;
  children: ReactNode;
}) {
  const toneClass = {
    default: 'bg-[var(--sp-sunken)] text-[var(--sp-ink-2)]',
    pri: 'bg-[var(--sp-primary-soft)] text-[var(--sp-primary-ink)]',
    solid: 'bg-[var(--sp-primary)] text-[var(--sp-on-primary)]',
    ok: 'bg-[var(--sp-ok-soft)] text-[var(--sp-ok)]',
    bad: 'bg-[var(--sp-bad-soft)] text-[var(--sp-bad)]',
    warn: 'bg-[var(--sp-warn-soft)] text-[var(--sp-warn)]',
  }[tone];
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-[11px] px-2 text-[11px] font-medium',
        toneClass,
        className,
      )}
    >
      {children}
    </span>
  );
}

export function ResultBanner({
  result,
  runText,
  action,
  className,
}: {
  result: SimpleTestResult | null;
  runText?: string;
  action?: ReactNode;
  className?: string;
}) {
  if (!result) return null;
  const toneClass = {
    run: 'bg-[var(--sp-primary-soft)] text-[var(--sp-primary-ink)]',
    ok: 'bg-[var(--sp-ok-soft)] text-[var(--sp-ok)]',
    bad: 'bg-[var(--sp-bad-soft)] text-[var(--sp-bad)]',
  }[result.state];

  return (
    <div
      role={result.state === 'bad' ? 'alert' : 'status'}
      className={cn('mt-3.5 flex items-start gap-2.5 rounded-[11px] px-3.5 py-3 text-[13px]', toneClass, className)}
    >
      {result.state === 'run' ? (
        <LoaderCircleIcon size={16} className="mt-0.5 shrink-0 animate-spin" />
      ) : result.state === 'ok' ? (
        <CircleCheckIcon size={16} className="mt-0.5 shrink-0" />
      ) : (
        <CircleXIcon size={16} className="mt-0.5 shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <b className="block font-semibold">{result.state === 'run' ? runText || result.title : result.title}</b>
        {result.desc && <small className="mt-0.5 block break-all text-xs opacity-90">{result.desc}</small>}
      </div>
      {action && <div className="ml-auto shrink-0">{action}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  danger = true,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('sm:max-w-[460px]', SETTINGS_DIALOG_CONTENT)}>
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-[var(--sp-ink)]">{title}</DialogTitle>
          <DialogDescription className="text-[13px] text-[var(--sp-ink-3)]">{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2 gap-2">
          <button type="button" className={SETTINGS_BTN} onClick={() => onOpenChange(false)}>
            取消
          </button>
          <button
            type="button"
            className={danger ? SETTINGS_BTN_DANGER : SETTINGS_BTN_PRIMARY}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
