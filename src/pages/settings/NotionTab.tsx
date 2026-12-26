import { useState } from 'react';
import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  PlugIcon,
  SendIcon,
} from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';
import type { AppSettings } from '@/types';
import {
  ResultBanner,
  SETTINGS_BTN,
  SETTINGS_BTN_GHOST,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SettingsChip,
  SettingsSwitch,
  type SimpleTestResult,
  tileToneStyle,
} from './shared';

interface Props {
  settings: AppSettings;
  testResult: SimpleTestResult | null;
  onChange: (patch: Partial<AppSettings>) => void;
  onVerify: () => void;
}

function OptionCard({
  selected,
  title,
  desc,
  onClick,
}: {
  selected: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex items-start gap-2.5 rounded-[10px] border px-3 py-2.5 text-left transition-colors',
        selected
          ? 'border-[var(--sp-ink)] bg-[var(--sp-surface-2)]'
          : 'border-[var(--sp-line)] bg-[var(--sp-surface)] hover:border-[var(--sp-line-2)] hover:bg-[var(--sp-surface-2)]/50',
      )}
    >
      <span
        className={cn(
          'mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full bg-[var(--sp-surface)]',
          selected ? 'border-[4px] border-[var(--sp-ink)]' : 'border border-[var(--sp-line-2)]',
        )}
      />
      <span>
        <b className="block text-[12.5px] font-semibold text-[var(--sp-ink)]">{title}</b>
        <small className="block text-[11.5px] text-[var(--sp-ink-3)]">{desc}</small>
      </span>
    </button>
  );
}

export function NotionTab({ settings, testResult, onChange, onVerify }: Props) {
  const [showToken, setShowToken] = useState(false);

  return (
    <div className="flex flex-col gap-3.5">
      {/* 连接卡片 */}
      <section className={cn(SETTINGS_CARD, 'px-5 py-4')}>
        <div className="mb-3.5 flex items-center gap-2.5">
          <span
            style={tileToneStyle(5)}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-[13px] font-bold"
          >
            N
          </span>
          <div>
            <b className="block text-[13.5px] font-semibold text-[var(--sp-ink)]">连接配置</b>
            <small className="text-[11.5px] text-[var(--sp-ink-3)]">
              Notion 内部集成凭据与目标页面
            </small>
          </div>
          {testResult?.state === 'ok' && (
            <SettingsChip tone="ok" className="ml-auto">
              <CheckIcon size={11} />
              已连接
            </SettingsChip>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="notion-token" className="text-[13px] font-medium text-[var(--sp-ink)]">
              Integration Token
            </label>
            <div className="relative flex gap-2">
              <input
                id="notion-token"
                type={showToken ? 'text' : 'password'}
                spellCheck={false}
                autoComplete="off"
                value={settings.notionApiKey}
                onChange={(e) => onChange({ notionApiKey: e.target.value })}
                placeholder="ntn_ 或 secret_ 开头"
                className={cn(SETTINGS_INPUT, 'pr-10 font-mono text-xs')}
              />
              <button
                type="button"
                aria-label={`${showToken ? '隐藏' : '显示'} Token`}
                onClick={() => setShowToken((prev) => !prev)}
                className={cn(SETTINGS_BTN_GHOST, SETTINGS_BTN_SM, 'absolute right-1 top-1 w-7 px-0')}
              >
                {showToken ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="notion-parent" className="text-[13px] font-medium text-[var(--sp-ink)]">
              目标父页面
            </label>
            <input
              id="notion-parent"
              spellCheck={false}
              value={settings.notionParentPageId}
              onChange={(e) => onChange({ notionParentPageId: e.target.value })}
              placeholder="粘贴页面链接或 32 位页面 ID"
              className={cn(SETTINGS_INPUT, 'font-mono text-xs')}
            />
            <span className="text-xs text-[var(--sp-ink-3)]">周报会写到这个页面下</span>
          </div>

          <div>
            <button
              type="button"
              disabled={testResult?.state === 'run'}
              onClick={onVerify}
              className={SETTINGS_BTN}
            >
              <PlugIcon size={14} />
              验证连接
            </button>
          </div>
        </div>

        <ResultBanner result={testResult} runText="正在验证 Token 和页面权限…" />
      </section>

      {/* 同步方式卡片 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(0)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <SendIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">同步方式</b>
            <small className="text-xs text-[var(--sp-ink-3)]">决定周报写到哪里、写成什么样</small>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-[var(--sp-ink)]">同步方式</span>
          <div className="grid grid-cols-2 gap-2.5">
            <OptionCard
              selected={(settings.notionSyncMode || 'append') === 'append'}
              title="追加到父页面正文"
              desc="每期周报接在同一页末尾"
              onClick={() => onChange({ notionSyncMode: 'append' })}
            />
            <OptionCard
              selected={settings.notionSyncMode === 'subpage'}
              title="创建父页面子页面"
              desc="每期周报单独一页，标题带日期"
              onClick={() => onChange({ notionSyncMode: 'subpage' })}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-[var(--sp-ink)]">内容格式</span>
          <div className="grid grid-cols-2 gap-2.5">
            <OptionCard
              selected={(settings.notionContentMode || 'markdown') === 'markdown'}
              title="转换为 Notion 段落"
              desc="标题、列表、加粗按 Notion 样式显示"
              onClick={() => onChange({ notionContentMode: 'markdown' })}
            />
            <OptionCard
              selected={settings.notionContentMode === 'code'}
              title="代码块原样保留"
              desc="整份 Markdown 放进一个代码块"
              onClick={() => onChange({ notionContentMode: 'code' })}
            />
          </div>
        </div>

        <div className="mt-2 flex items-center gap-3.5 border-t border-[var(--sp-line)] pt-3.5">
          <div className="flex-1">
            <b className="block text-[13px] font-medium text-[var(--sp-ink)]">自动同步</b>
            <small className="text-xs text-[var(--sp-ink-3)]">周报生成完成后自动同步到 Notion</small>
          </div>
          <SettingsSwitch
            checked={settings.notionAutoSync}
            onCheckedChange={(checked) => onChange({ notionAutoSync: checked })}
            ariaLabel="自动同步"
          />
        </div>
      </section>
    </div>
  );
}
