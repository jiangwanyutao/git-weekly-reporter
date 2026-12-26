import { useState } from 'react';
import {
  ChevronRightIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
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
import { Select } from '@/components/ui/mellow';
import {
  type ProviderTestResult,
  SETTINGS_BTN,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_DIALOG_CONTENT,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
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

  const renderProviderStatus = (provider: ModelProvider) => {
    const isRunning = testingProviderId === provider.id;
    const rawTest = testResults[provider.id];
    const validTest =
      rawTest && rawTest.configKey === providerTestKey(provider, proxyUrl) ? rawTest : undefined;
    if (isRunning) {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] text-[var(--sp-ink-3)]">
          <LoaderCircleIcon size={12} className="animate-spin" />
          测试中
        </span>
      );
    }
    if (validTest?.state === 'ok') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] text-[var(--sp-ok)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--sp-ok)]" />
          正常{validTest.ms !== undefined ? ` ${validTest.ms}ms` : ''}
        </span>
      );
    }
    if (validTest?.state === 'bad') {
      return (
        <span title={validTest.message} className="inline-flex max-w-[140px] items-center gap-1 truncate text-[11.5px] text-[var(--sp-bad)]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--sp-bad)]" />
          <span className="truncate">{validTest.message}</span>
        </span>
      );
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 第一段：模型分配（周报生成模型 + 看图兜底模型收拢在同一张紧凑双行卡里，一屏全览） */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[12px] font-medium text-[var(--sp-ink-3)]">模型分配</h2>
          {isDirty && <span className="text-[11.5px] text-[var(--sp-warn)]">有未保存更改</span>}
        </div>

        <div
          data-vision-model-bar
          className={cn(SETTINGS_CARD, 'divide-y divide-[var(--sp-line)] px-4')}
        >
          {/* 行 1：周报生成模型 */}
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-[160px] flex-1">
              <div className="flex items-center gap-2">
                <b className="text-[13px] font-medium text-[var(--sp-ink)]">周报生成模型</b>
                {activeProvider && renderProviderStatus(activeProvider)}
              </div>
              <small className="mt-0.5 block text-[11.5px] text-[var(--sp-ink-3)]">
                周报与对话默认模型
              </small>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="w-[228px] max-w-full">
                <Select
                  size="sm"
                  aria-label="选择周报生成模型提供商"
                  value={activeProvider?.id ?? ''}
                  onValueChange={(value) => onSetActive(value)}
                  options={providers.map((p) => ({
                    value: p.id,
                    label: `${p.name || '未命名提供商'} · ${p.model || '未填'}`,
                  }))}
                />
              </div>
              {activeProvider && (
                <button
                  type="button"
                  disabled={testingProviderId !== null}
                  title="测试主模型连接"
                  onClick={() => onTestProvider(activeProvider.id)}
                  className={cn(SETTINGS_BTN, SETTINGS_BTN_SM, 'h-8 px-2.5')}
                >
                  <ZapIcon size={12} />
                  测试
                </button>
              )}
            </div>
          </div>

          {/* 行 2：看图 / 桌面自动化兜底模型 */}
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-[160px] flex-1">
              <b className="block text-[13px] font-medium text-[var(--sp-ink)]">看图兜底模型</b>
              <small className="mt-0.5 block text-[11.5px] text-[var(--sp-ink-3)]">
                钉钉自动填表兜底，默认跟随主模型
              </small>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="w-[180px] max-w-full">
                <Select
                  size="sm"
                  aria-label="选择看图模型提供商"
                  placeholder="跟随主模型"
                  value={visionSelectValue}
                  onValueChange={(value) => {
                    if (value === FOLLOW_ACTIVE_VALUE) onVisionProviderChange(undefined);
                    else onVisionProviderChange(value);
                  }}
                  options={[
                    {
                      value: FOLLOW_ACTIVE_VALUE,
                      label: `跟随主模型（${activeProvider?.name || '未设'}）`,
                    },
                    ...providers.map((p) => ({
                      value: p.id,
                      label: `${p.name || '未命名提供商'}`,
                    })),
                  ]}
                />
              </div>
              <input
                type="text"
                aria-label="看图模型名覆盖"
                value={visionModel ?? ''}
                onChange={(e) => onVisionModelChange(e.target.value.trim() ? e.target.value : undefined)}
                placeholder={selectedVisionProvider?.model || '覆盖模型名（可选）'}
                className={cn(SETTINGS_INPUT, 'h-8 w-[152px] font-mono text-[11.5px]')}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 第二段：已配置提供商（完整双列整齐网格，点击卡片打开右侧抽屉编辑） */}
      <section className="flex flex-col gap-2">
        <h2 className="text-[12px] font-medium text-[var(--sp-ink-3)]">
          已配置提供商 · {providers.length}
        </h2>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {providers.map((provider) => {
            const isActive = provider.id === activeProviderId;
            const tone = toneIndex(provider.id || provider.name);
            const displayName = provider.name.trim() || '未命名提供商';
            const subtitle = [
              provider.model || '未填模型',
              protocolLabel(provider.protocol),
              provider.disableThinking && THINKING_PROTOCOLS.includes(provider.protocol) ? '关思考' : '',
            ]
              .filter(Boolean)
              .join(' · ');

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
                  'group/prov flex h-[64px] cursor-pointer items-center gap-3 px-3.5 text-left transition-colors hover:border-[var(--sp-line-2)] hover:bg-[var(--sp-surface-2)]/60 focus-visible:outline-none focus-visible:shadow-[var(--sp-ring)]',
                  isActive && 'bg-[var(--sp-surface-2)]/50',
                )}
              >
                <span
                  style={tileToneStyle(tone)}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-[12.5px] font-semibold"
                >
                  {tileInitial(displayName)}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <b title={displayName} className="truncate text-[13px] font-semibold text-[var(--sp-ink)]">
                      {displayName}
                    </b>
                    {renderProviderStatus(provider)}
                  </div>
                  <small title={subtitle} className="mt-0.5 block truncate text-[11.5px] text-[var(--sp-ink-3)]">
                    {subtitle}
                  </small>
                </div>

                <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    disabled={testingProviderId !== null}
                    title="测试连接"
                    aria-label={`测试${displayName}`}
                    onClick={() => onTestProvider(provider.id)}
                    className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--sp-ink-3)] opacity-0 transition-all hover:bg-[var(--sp-sunken)] hover:text-[var(--sp-ink)] group-hover/prov:opacity-100 focus-visible:opacity-100 disabled:opacity-40"
                  >
                    <ZapIcon size={13} />
                  </button>
                  {isActive ? (
                    <span className="inline-flex h-[26px] items-center gap-1.5 px-1.5 text-[11.5px] font-medium text-[var(--sp-ok)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--sp-ok)]" />
                      在用
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSetActive(provider.id)}
                      className={cn(SETTINGS_BTN, SETTINGS_BTN_SM, 'h-[26px] px-2.5 text-[11.5px]')}
                    >
                      使用
                    </button>
                  )}
                  <ChevronRightIcon size={13} className="text-[var(--sp-ink-3)] opacity-45" />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 选择预设对话框 */}
      <Dialog open={presetOpen} onOpenChange={onPresetOpenChange}>
        <DialogContent className={cn('sm:max-w-[580px]', SETTINGS_DIALOG_CONTENT)}>
          <DialogHeader>
            <DialogTitle className="text-[15px] font-semibold text-[var(--sp-ink)]">添加提供商</DialogTitle>
            <DialogDescription className="text-[12.5px] text-[var(--sp-ink-3)]">
              选一个预设，之后在右侧抽屉填写 API Key 和模型
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 py-1 sm:grid-cols-3">
            {PROVIDER_PRESETS.map((preset, index) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onPresetOpenChange(false);
                  onSelectPreset(preset.id);
                }}
                className="flex flex-col items-start gap-1.5 rounded-[10px] border border-[var(--sp-line)] bg-[var(--sp-surface)] p-3 text-left transition-colors hover:border-[var(--sp-line-2)] hover:bg-[var(--sp-surface-2)]"
              >
                <span
                  style={tileToneStyle(index)}
                  className="grid h-7 w-7 place-items-center rounded-[7px] text-[12px] font-semibold"
                >
                  {tileInitial(preset.name)}
                </span>
                <b className="text-[12.5px] font-semibold text-[var(--sp-ink)]">{preset.name}</b>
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
        <DialogContent className={cn('sm:max-w-[620px]', SETTINGS_DIALOG_CONTENT)}>
          <DialogHeader>
            <DialogTitle className="text-[15px] font-semibold text-[var(--sp-ink)]">导入模型提供商</DialogTitle>
            <DialogDescription className="text-[12.5px] text-[var(--sp-ink-3)]">
              粘贴本应用供应商、CC Switch 单供应商或 OpenCode V1 配置 JSON
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 py-1">
            <textarea
              id="provider-import-json"
              rows={8}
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
            {importError && (
              <span role="alert" className="flex items-start gap-1.5 text-xs text-[var(--sp-bad)]">
                <CircleAlertIcon size={14} className="mt-0.5 shrink-0" />
                {importError}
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
