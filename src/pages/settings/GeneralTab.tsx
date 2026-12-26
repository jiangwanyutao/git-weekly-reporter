import { SegmentedControl } from '@/components/ui/mellow';
import { cn } from '@/lib/utils';
import type { AppSettings } from '@/types';
import { SETTINGS_CARD } from './shared';

interface GeneralTabProps {
  theme: AppSettings['theme'];
  onThemeChange: (theme: AppSettings['theme']) => void;
}

const THEME_OPTIONS: { value: AppSettings['theme']; label: string }[] = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
];

export function GeneralTab({
  theme,
  onThemeChange,
}: GeneralTabProps) {
  return (
    <div className="flex flex-col gap-3">
      <section className={cn(SETTINGS_CARD, 'divide-y divide-[var(--sp-line)] px-5')}>
        <div className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="min-w-[200px] flex-1">
            <b className="block text-[13.5px] font-medium text-[var(--sp-ink)]">外观主题</b>
            <small className="mt-0.5 block text-[12px] text-[var(--sp-ink-3)]">
              Ctrl+K 也可随时切换
            </small>
          </div>
          <SegmentedControl
            size="sm"
            aria-label="主题"
            value={theme}
            onValueChange={(val) => onThemeChange(val as AppSettings['theme'])}
            options={THEME_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
          />
        </div>
      </section>
    </div>
  );
}
