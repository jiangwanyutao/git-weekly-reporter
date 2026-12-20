import { useState } from 'react';
import {
  BotIcon,
  CheckIcon,
  CircleAlertIcon,
  EyeIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  ZapIcon,
} from '@animateicons/react/lucide';
import { PROVIDER_PRESETS, PROVIDER_PROTOCOLS } from '@/lib/provider-config';
import { importProviderConfigs } from '@/lib/provider-import';
import { cn } from '@/lib/utils';
import type { ModelProvider } from '@/types';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  type ProviderTestResult,
  SETTINGS_BTN,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_DIALOG_CONTENT,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
  SettingsChip,
  THINKING_PROTOCOLS,
  providerTestKey,
  tileInitial,
  tileToneStyle,
  toneIndex,
} from './shared';

const PRESET_NOTES: Record<string, string> = {
  custom: '任意 OpenAI 兼容接口',
  openai: 'Chat Completions',
  responses: 'Responses 接口',
  anthropic: 'Messages 接口',
  gemini: 'generateContent',
  ark: '订阅套餐地址',
  'opencode-go': '带会话请求头',
};

interface Props {
  providers: ModelProvider[];
  activeProviderId: string;
  visionProviderId?: string;
  visionModel?: string;
  isDirty: boolean;
  proxyUrl?: string;
  testingProviderId: string | null;
  testResults: Record<string, ProviderTestResult>;
  presetOpen: boolean;
  onPresetOpenChange: (open: boolean) => void;
  importOpen: boolean;
  onImportOpenChange: (open: boolean) => void;
  onOpenProvider: (id: string) => void;
  onSelectPreset: (presetId: string) => void;
  onImportProviders: (providers: ModelProvider[]) => void;
  onSetActive: (id: string) => void;
  onVisionProviderChange: (providerId: string | undefined) => void;
  onVisionModelChange: (model: string | undefined) => void;
  onTestProvider: (id: string) => void;
}

const FOLLOW_ACTIVE_VALUE = '__follow_active__';

export function ModelsTab({
  providers,
  activeProviderId,
  visionProviderId,
  visionModel,
  isDirty,
  proxyUrl,
  testingProviderId,
  testResults,
  presetOpen,
  onPresetOpenChange,
  importOpen,
  onImportOpenChange,
  onOpenProvider,
  onSelectPreset,
  onImportProviders,
  onSetActive,
  onVisionProviderChange,
  onVisionModelChange,
  onTestProvider,
}: Props) {
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');

  const activeProvider = providers.find((p) => p.id === activeProviderId) ?? providers[0];
  const selectedVisionProvider =
    (visionProviderId ? providers.find((p) => p.id === visionProviderId) : undefined) ?? activeProvider;
  const visionSelectValue =
    visionProviderId && providers.some((p) => p.id === visionProviderId)
      ? visionProviderId
      : FOLLOW_ACTIVE_VALUE;
  const protocolLabel = (protocol: string) =>
    PROVIDER_PROTOCOLS.find((item) => item.value === protocol)?.label ?? protocol;

  const handleImportSubmit = () => {
    try {
      const imported = importProviderConfigs(importText);
      onImportProviders(imported);
      setImportText('');
      setImportError('');
      onImportOpenChange(false);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="max-w-[1180px]">
      <div className="mb-4 flex items-center gap-2.5 rounded-[12px] bg-[var(--sp-primary-soft)] px-4 py-3 text-[13px] text-[var(--sp-primary-ink)]">
        <BotIcon size={16} className="shrink-0" />
        <span className="min-w-0 truncate">
          {activeProvider ? (
            <>
              在用：<b className="font-semibold">{activeProvider.name || '未命名提供商'}</b> ·{' '}
              <span className="font-mono text-xs">{activeProvider.model || '未填写模型名'}</span>
            </>
          ) : (
            '尚未选择在用提供商'
          )}
        </span>
        {isDirty && (
          <SettingsChip tone="warn" className="ml-auto shrink-0">
            保存后生效
          </SettingsChip>
        )}
      </div>

      {/* 看图模型配置条：用于自动填写钉钉周报等桌面视觉定位，默认跟随当前在用模型 */}
      <div
        data-vision-model-bar
        className={cn(SETTINGS_CARD, 'mb-4 flex flex-wrap items-center gap-3 px-4 py-3')}
      >
        <div className="flex min-w-[180px] items-center gap-2 text-[13px] text-[var(--sp-ink)]">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[var(--sp-primary-soft)] text-[var(--sp-primary-ink)]">
            <EyeIcon size={15} />
          </span>
          <div className="min-w-0">
            <div className="font-semibold leading-tight">看图模型</div>
            <div className="text-[11.5px] text-[var(--sp-ink-3)]">自动填钉钉周报定位界面使用</div>
          </div>
        </div>
        <div className="flex min-w-[220px] flex-1 flex-wrap items-center gap-2">
          <Select
            value={visionSelectValue}
            onValueChange={(value) => {
              if (value === FOLLOW_ACTIVE_VALUE) {
                onVisionProviderChange(undefined);
              } else {
                onVisionProviderChange(value);
              }
            }}
          >
            <SelectTrigger
              aria-label="选择看图模型提供商"
              className={cn(SETTINGS_INPUT, 'w-[240px] max-w-full flex-1')}
            >
              <SelectValue placeholder="跟随当前在用模型" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FOLLOW_ACTIVE_VALUE}>
                跟随当前在用模型（{activeProvider ? `${activeProvider.name} · ${activeProvider.model || '未填'}` : '未设置'}）
              </SelectItem>
              {providers.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name || '未命名提供商'} · {p.model || '未填写模型名'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <input
            type="text"
            aria-label="看图模型名覆盖"
            value={visionModel ?? ''}
            onChange={(e) => onVisionModelChange(e.target.value.trim() ? e.target.value : undefined)}
            placeholder={
              selectedVisionProvider?.model
                ? `默认模型：${selectedVisionProvider.model}`
                : '可选：覆盖看图模型名'
            }
            className={cn(SETTINGS_INPUT, 'w-[220px] max-w-full font-mono text-xs')}
          />
        </div>
      </div>

      {/* 正方形卡片网格（窄内容区自动降为 210px 最小宽并取消强制正方形高度） */}
      <div className="sp-models-grid grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
        {providers.map((provider) => {
          const isActive = provider.id === activeProviderId;
          const isRunning = testingProviderId === provider.id;
          const rawTest = testResults[provider.id];
          const validTest =
            rawTest && rawTest.configKey === providerTestKey(provider, proxyUrl) ? rawTest : undefined;
          const tone = toneIndex(provider.id || provider.name);
          const displayName = provider.name.trim() || '未命名提供商';

          return (
            <div
              key={provider.id}
              data-provider-card={provider.id}
              role="button"
              tabIndex={0}
              aria-label={`编辑${displayName}`}
              onClick={() => onOpenProvider(provider.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenProvider(provider.id);
                }
              }}
              className={cn(
                SETTINGS_CARD,
                'sp-model-card relative flex aspect-square min-h-0 cursor-pointer flex-col overflow-hidden p-[18px] text-left transition-all hover:-translate-y-0.5 hover:border-[var(--sp-line-2)] hover:shadow-[0_2px_4px_rgb(40_30_120/0.06),0_12px_28px_rgb(40_30_120/0.1)] focus-visible:outline-none focus-visible:shadow-[var(--sp-ring)]',
                isActive &&
                  'border-2 border-[var(--sp-primary)] p-[17px] shadow-[var(--sp-ring),var(--sp-shadow)] hover:border-[var(--sp-primary)]',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span
                  style={tileToneStyle(tone)}
                  className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[13px] text-[17px] font-bold"
                >
                  {tileInitial(displayName)}
                </span>
                {isActive ? (
                  <SettingsChip tone="solid">
                    <CheckIcon size={12} />
                    在用
                  </SettingsChip>
                ) : provider.builtin ? (
                  <SettingsChip>内置</SettingsChip>
                ) : null}
              </div>

              <h3
                title={displayName}
                className="mt-4 truncate text-base font-semibold tracking-[-0.01em] text-[var(--sp-ink)]"
              >
                {displayName}
              </h3>
              <div
                title={provider.model || undefined}
                className="mt-0.5 truncate font-mono text-xs text-[var(--sp-ink-2)]"
              >
                {provider.model || '未填写模型名'}
              </div>
              <div className="mt-0.5 truncate text-xs text-[var(--sp-ink-3)]">
                {protocolLabel(provider.protocol)}
                {provider.disableThinking && THINKING_PROTOCOLS.includes(provider.protocol)
                  ? ' · 已关闭思考'
                  : ''}
              </div>

              <div className="mt-auto flex min-w-0 flex-col gap-2.5 pt-2">
                {isRunning ? (
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--sp-primary-ink)]">
                    <LoaderCircleIcon size={13} className="shrink-0 animate-spin" />
                    <span className="truncate">测试中…</span>
                  </span>
                ) : validTest?.state === 'ok' ? (
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--sp-ok)]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--sp-ok)]" />
                    <span className="truncate">
                      连接正常{validTest.ms !== undefined ? ` · ${validTest.ms}ms` : ''}
                    </span>
                  </span>
                ) : validTest?.state === 'bad' ? (
                  <span
                    title={validTest.message}
                    className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--sp-bad)]"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--sp-bad)]" />
                    <span className="truncate">{validTest.message}</span>
                  </span>
                ) : (
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--sp-ink-3)]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--sp-line-2)]" />
                    <span className="truncate">未测试</span>
                  </span>
                )}

                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={testingProviderId !== null}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTestProvider(provider.id);
                    }}
                    className={cn(SETTINGS_BTN, SETTINGS_BTN_SM, 'flex-1')}
                  >
                    <ZapIcon size={13} />
                    测试
                  </button>
                  {isActive ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProvider(provider.id);
                      }}
                      className={cn(SETTINGS_BTN, SETTINGS_BTN_SM, 'flex-1')}
                    >
                      <PencilIcon size={13} />
                      编辑
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetActive(provider.id);
                      }}
                      className={cn(SETTINGS_BTN, SETTINGS_BTN_SM, 'flex-1')}
                    >
                      <CheckIcon size={13} />
                      设为在用
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {/* 虚线添加提供商方块 */}
        <button
          type="button"
          data-add-provider-card
          onClick={() => onPresetOpenChange(true)}
          className="sp-model-card flex aspect-square min-h-0 flex-col items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-dashed border-[var(--sp-line-2)] bg-transparent text-[var(--sp-ink-2)] transition-colors hover:border-[var(--sp-primary)] hover:bg-[var(--sp-primary-soft)] hover:text-[var(--sp-primary-ink)]"
        >
          <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[var(--sp-primary-soft)] text-[var(--sp-primary-ink)]">
            <PlusIcon size={18} />
          </span>
          <b className="text-[13px] font-semibold">添加提供商</b>
          <small className="text-xs text-[var(--sp-ink-3)]">从预设选择或自定义</small>
        </button>
      </div>

      {/* 选择预设对话框 */}
      <Dialog open={presetOpen} onOpenChange={onPresetOpenChange}>
        <DialogContent className={cn('sm:max-w-[680px]', SETTINGS_DIALOG_CONTENT)}>
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-[var(--sp-ink)]">添加提供商</DialogTitle>
            <DialogDescription className="text-[13px] text-[var(--sp-ink-3)]">
              选一个预设，之后在右侧填写 API Key 和模型
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2.5 py-2">
            {PROVIDER_PRESETS.map((preset, index) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onPresetOpenChange(false);
                  onSelectPreset(preset.id);
                }}
                className="flex flex-col items-start gap-2 rounded-[12px] border border-[var(--sp-line-2)] bg-[var(--sp-surface)] p-3.5 text-left transition-colors hover:border-[var(--sp-primary)] hover:bg-[var(--sp-primary-soft)]"
              >
                <span
                  style={tileToneStyle(index)}
                  className="grid h-8 w-8 place-items-center rounded-[9px] text-[13px] font-bold"
                >
                  {tileInitial(preset.name)}
                </span>
                <b className="text-[13px] font-semibold text-[var(--sp-ink)]">{preset.name}</b>
                <small className="text-[11.5px] text-[var(--sp-ink-3)]">
                  {PRESET_NOTES[preset.id] ?? preset.protocol}
                </small>
              </button>
            ))}
          </div>
          <DialogFooter>
            <button type="button" className={SETTINGS_BTN} onClick={() => onPresetOpenChange(false)}>
              取消
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 导入 JSON 对话框 */}
      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          onImportOpenChange(open);
          if (!open) {
            setImportText('');
            setImportError('');
          }
        }}
      >
        <DialogContent className={cn('sm:max-w-[680px]', SETTINGS_DIALOG_CONTENT)}>
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-[var(--sp-ink)]">导入模型提供商</DialogTitle>
            <DialogDescription className="text-[13px] text-[var(--sp-ink-3)]">
              粘贴本应用供应商、CC Switch 单供应商或 OpenCode V1 配置 JSON，导入到待保存配置
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 py-1">
            <label htmlFor="provider-import-json" className="text-[13px] font-medium text-[var(--sp-ink)]">
              配置 JSON
            </label>
            <textarea
              id="provider-import-json"
              rows={9}
              spellCheck={false}
              autoComplete="off"
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportError('');
              }}
              placeholder={'{"name": "我的中转", "protocol": "openai", "baseUrl": "https://example.com/v1", "model": "gpt-5"}'}
              className={cn(
                SETTINGS_INPUT,
                'h-auto resize-y py-2.5 font-mono text-xs leading-relaxed',
                importError && SETTINGS_INPUT_ERR,
              )}
            />
            {importError ? (
              <span role="alert" className="flex items-start gap-1.5 text-xs text-[var(--sp-bad)]">
                <CircleAlertIcon size={14} className="mt-0.5 shrink-0" />
                {importError}
              </span>
            ) : (
              <span className="text-xs text-[var(--sp-ink-3)]">
                导入会追加到提供商列表并选中首项，现有配置保留；不支持 V2 或任意 npm SDK
              </span>
            )}
          </div>
          <DialogFooter className="gap-2">
            <button
              type="button"
              className={SETTINGS_BTN}
              onClick={() => {
                onImportOpenChange(false);
                setImportText('');
                setImportError('');
              }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={!importText.trim()}
              className={SETTINGS_BTN_PRIMARY}
              onClick={handleImportSubmit}
            >
              导入到待保存配置
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
