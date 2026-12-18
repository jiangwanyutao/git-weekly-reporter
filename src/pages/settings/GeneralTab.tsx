import { PaletteIcon } from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';
import type { AppSettings, UiMode } from '@/types';
import { SETTINGS_CARD, tileToneStyle } from './shared';

interface GeneralTabProps {
  defaultMode: UiMode;
  theme: AppSettings['theme'];
  onDefaultModeChange: (mode: UiMode) => void;
  onThemeChange: (theme: AppSettings['theme']) => void;
}

const MODE_OPTIONS: { value: UiMode; title: string; desc: string }[] = [
  { value: 'classic', title: '经典模式', desc: '仪表盘、提交列表和周报预览' },
  { value: 'agent', title: 'Agent 模式', desc: '对话台，支持自然语言生成与整理周报' },
];

const THEME_OPTIONS: { value: AppSettings['theme']; label: string }[] = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
];

export function GeneralTab({
  defaultMode,
  theme,
  onDefaultModeChange,
  onThemeChange,
}: GeneralTabProps) {
  return (
    <div className="flex max-w-[820px] flex-col gap-4">
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
            style={tileToneStyle(0)}
          >
            <PaletteIcon size={17} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold">外观与模式</b>
            <small className="text-xs text-[var(--sp-ink-3)]">主题选择后立即预览，保存后生效</small>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">默认界面</span>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {MODE_OPTIONS.map((opt) => {
              const active = defaultMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onDefaultModeChange(opt.value)}
                  className={cn(
                    'flex gap-2.5 rounded-[11px] border px-3.5 py-3 text-left transition-colors',
                    active
                      ? 'border-[var(--sp-primary)] bg-[var(--sp-primary-soft)]'
                      : 'border-[var(--sp-line-2)] bg-[var(--sp-surface)] hover:border-[var(--sp-primary)]',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 rounded-full border bg-[var(--sp-surface)]',
                      active
                        ? 'border-[5px] border-[var(--sp-primary)]'
                        : 'border-[1.5px] border-[var(--sp-line-2)]',
                    )}
                  />
                  <span>
                    <b className="block text-[13px] font-semibold">{opt.title}</b>
                    <small className="text-xs text-[var(--sp-ink-3)]">{opt.desc}</small>
                  </span>
                </button>
              );
            })}
          </div>
          <span className="text-xs text-[var(--sp-ink-3)]">
            启动时打开的模式，也可以用标题栏中间的按钮切换
          </span>
        </div>

        <div className="mt-[18px] flex flex-col gap-2">
          <span className="text-[13px] font-medium">主题</span>
          <div className="inline-flex w-max gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onThemeChange(opt.value)}
                className={cn(
                  'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-colors',
                  theme === opt.value
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                    : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
