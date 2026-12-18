import { useEffect, useRef, useState } from 'react';
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
  TrashIcon,
  XIcon,
  ZapIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { PROVIDER_PROTOCOLS, validateProvider } from '@/lib/provider-config';
import { fetchProviderModels, type ProviderModel } from '@/lib/provider-models';
import { cn } from '@/lib/utils';
import type { ModelProvider, ProviderProtocol } from '@/types';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ProviderAdvancedSection } from './ProviderAdvancedSection';
import {
  ConfirmDialog,
  type ProviderTestResult,
  SETTINGS_BTN,
  SETTINGS_BTN_DANGER,
  SETTINGS_BTN_GHOST,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
  SettingsSwitch,
  THINKING_PROTOCOLS,
  jsonObjectError,
  providerEndpointPreview,
  providerTestKey,
  safeProviderMessage,
  tileInitial,
  tileToneStyle,
  toneIndex,
} from './shared';

interface Props {
  provider: ModelProvider | null;
  isActive: boolean;
  proxyUrl?: string;
  testing: boolean;
  testDisabled: boolean;
  testResult?: ProviderTestResult;
  forceAdvancedOpen?: boolean;
  onClose: () => void;
  onUpdate: (id: string, patch: Partial<ModelProvider>) => void;
  onDelete: (id: string) => void;
  onSetActive: (id: string) => void;
  onTest: (id: string) => void;
}

export function ProviderDrawer({
  provider,
  isActive,
  proxyUrl,
  testing,
  testDisabled,
  testResult,
  forceAdvancedOpen,
  onClose,
  onUpdate,
  onDelete,
  onSetActive,
  onTest,
}: Props) {
  const [showKey, setShowKey] = useState(false);
  const [advOpen, setAdvOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [modelResult, setModelResult] = useState<{
    configKey: string;
    loading: boolean;
    models: ProviderModel[];
    error: string;
  } | null>(null);
  const modelRequestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setShowKey(false);
    setAdvOpen(Boolean(forceAdvancedOpen || provider?.customHeaders?.trim() || provider?.customBody?.trim()));
  }, [provider?.id, forceAdvancedOpen]);

  const endpointMode = provider ? provider.endpointMode ?? (provider.builtin ? 'base' : 'full') : 'base';
  const modelConfigKey = provider
    ? JSON.stringify([
        provider.id, provider.baseUrl, provider.protocol, endpointMode,
        provider.authMode, provider.apiKey, provider.customHeaders, provider.customBody, proxyUrl,
      ])
    : '';
  const latestModelConfigRef = useRef(modelConfigKey);
  latestModelConfigRef.current = modelConfigKey;

  useEffect(() => {
    setModelResult(null);
    return () => {
      modelRequestRef.current?.abort();
      modelRequestRef.current = null;
    };
  }, [modelConfigKey]);

  const currentModels = modelResult?.configKey === modelConfigKey ? modelResult : null;

  const handleFetchModels = async () => {
    if (!provider) return;
    modelRequestRef.current?.abort();
    const controller = new AbortController();
    modelRequestRef.current = controller;
    setModelResult({ configKey: modelConfigKey, loading: true, models: [], error: '' });
    const isCurrent = () =>
      !controller.signal.aborted &&
      modelRequestRef.current === controller &&
      latestModelConfigRef.current === modelConfigKey;
    try {
      const models = await fetchProviderModels(provider, controller.signal, proxyUrl);
      if (isCurrent()) {
        setModelResult({ configKey: modelConfigKey, loading: false, models, error: '' });
        if (models.length === 0) toast.info('未拉取到可用模型', { description: '请手动填写模型名' });
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error('拉取模型失败:', error);
      const safeMsg = safeProviderMessage(
        error instanceof Error ? error.message : '拉取模型失败，请检查地址与认证配置',
        provider,
        proxyUrl,
      );
      setModelResult({ configKey: modelConfigKey, loading: false, models: [], error: safeMsg });
      toast.error('拉取模型失败', { description: safeMsg });
    }
  };

  const handleDeleteClick = () => {
    if (!provider || provider.builtin) return;
    if (isActive) {
      toast.error('在用的提供商不能删除', { description: '先把其他提供商设为在用' });
      return;
    }
    setConfirmDeleteOpen(true);
  };

  let extraConfigErr = '';
  if (provider && !jsonObjectError(provider.customHeaders) && !jsonObjectError(provider.customBody)) {
    try {
      validateProvider(provider, false);
    } catch (error) {
      extraConfigErr = error instanceof Error ? error.message : String(error);
    }
  }

  const endpointPreview = provider ? providerEndpointPreview(provider) : '';
  const visibleTestResult =
    provider && testResult && testResult.configKey === providerTestKey(provider, proxyUrl) ? testResult : undefined;

  return (
    <>
      <Sheet open={Boolean(provider)} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side="right"
          className="top-10 flex h-[calc(100vh-40px)] w-[min(480px,calc(100vw-24px))] max-w-[calc(100vw-24px)] flex-col gap-0 border-l border-[var(--sp-line)] bg-[var(--sp-surface)] p-0 text-[var(--sp-ink)] shadow-[var(--sp-shadow-lg)] sm:max-w-[480px] [&>button:first-of-type]:hidden"
        >
          {provider && (
            <>
              <div className="flex items-center gap-3 border-b border-[var(--sp-line)] px-5 py-[18px]">
                <span
                  style={tileToneStyle(toneIndex(provider.id || provider.name))}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-[11px] text-[15px] font-bold"
                >
                  {tileInitial(provider.name || '未命名')}
                </span>
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate text-base font-semibold text-[var(--sp-ink)]">
                    {provider.name.trim() || '未命名提供商'}
                  </SheetTitle>
                  <SheetDescription className="truncate text-xs text-[var(--sp-ink-3)]">
                    {isActive ? '在用 · ' : ''}
                    {provider.builtin ? '内置提供商，名称和协议不能修改' : '自定义提供商'}
                  </SheetDescription>
                </div>
                <button type="button" aria-label="关闭" onClick={onClose} className={cn(SETTINGS_BTN_GHOST, 'h-8 w-8 px-0')}>
                  <XIcon size={16} />
                </button>
              </div>

              <div className="flex flex-1 flex-col gap-[18px] overflow-auto p-5">
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="prov-name" className="text-[13px] font-medium">提供商名称</label>
                    <input
                      id="prov-name"
                      disabled={provider.builtin}
                      value={provider.name}
                      onChange={(e) => onUpdate(provider.id, { name: e.target.value })}
                      placeholder="例如 火山方舟"
                      className={cn(SETTINGS_INPUT, !provider.name.trim() && SETTINGS_INPUT_ERR)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="prov-protocol" className="text-[13px] font-medium">接口协议</label>
                    <Select
                      disabled={provider.builtin}
                      value={provider.protocol}
                      onValueChange={(value: ProviderProtocol) => onUpdate(provider.id, { protocol: value })}
                    >
                      <SelectTrigger
                        id="prov-protocol"
                        aria-label="接口协议"
                        className="h-9 rounded-[9px] border-[var(--sp-line-2)] bg-[var(--sp-surface)] text-[13px] text-[var(--sp-ink)] disabled:bg-[var(--sp-sunken)] disabled:text-[var(--sp-ink-3)] [&>span]:truncate"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PROVIDER_PROTOCOLS.map((item) => (
                          <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="prov-url" className="text-[13px] font-medium">接口地址</label>
                  <input
                    id="prov-url"
                    spellCheck={false}
                    value={provider.baseUrl}
                    onChange={(e) => onUpdate(provider.id, { baseUrl: e.target.value })}
                    placeholder={endpointMode === 'base' ? 'https://example.com/v1' : 'https://example.com/v1/chat/completions'}
                    className={cn(SETTINGS_INPUT, 'font-mono text-xs')}
                  />
                  <div className="inline-flex w-fit gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
                    {([['base', '基础地址 · 自动拼接'], ['full', '完整请求地址']] as const).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onUpdate(provider.id, { endpointMode: mode })}
                        className={cn(
                          'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-all',
                          endpointMode === mode
                            ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                            : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span data-endpoint-preview className="break-all text-xs text-[var(--sp-ink-3)]">
                    {endpointPreview ? <>实际请求：<span className="font-mono text-xs">{endpointPreview}</span></> : '填写有效地址后显示实际请求地址'}
                  </span>
                  {/^https:\/\/opencode\.ai\/zen\/go\/?(?:[?#]|$)/i.test(provider.baseUrl.trim()) && (
                    <span className="text-xs text-[var(--sp-ink-3)]">OpenCode Go 的订阅页面地址会自动转换为 API 地址</span>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="prov-auth" className="text-[13px] font-medium">认证方式</label>
                  <Select
                    value={provider.authMode ?? 'auto'}
                    onValueChange={(authMode: 'auto' | 'bearer' | 'api-key' | 'none') => onUpdate(provider.id, { authMode })}
                  >
                    <SelectTrigger id="prov-auth" aria-label="认证方式" className="h-9 rounded-[9px] border-[var(--sp-line-2)] bg-[var(--sp-surface)] text-[13px] text-[var(--sp-ink)]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">自动（按协议）</SelectItem>
                      <SelectItem value="bearer">Authorization: Bearer</SelectItem>
                      <SelectItem value="api-key">x-api-key 请求头</SelectItem>
                      <SelectItem value="none">不认证</SelectItem>
                    </SelectContent>
                  </Select>
                  <span className="text-xs text-[var(--sp-ink-3)]">默认按协议设置请求头；无需密钥的服务可选不认证。</span>
                </div>

                {provider.authMode === 'none' ? (
                  <div className="text-xs text-[var(--sp-ink-3)]">当前无需认证</div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="prov-key" className="text-[13px] font-medium">API Key</label>
                    <div className="relative flex gap-2">
                      <input
                        id="prov-key"
                        type={showKey ? 'text' : 'password'}
                        spellCheck={false}
                        autoComplete="off"
                        value={provider.apiKey}
                        onChange={(e) => onUpdate(provider.id, { apiKey: e.target.value })}
                        placeholder="粘贴 API Key"
                        className={cn(SETTINGS_INPUT, 'pr-10 font-mono text-xs')}
                      />
                      <button
                        type="button"
                        aria-label={`${showKey ? '隐藏' : '显示'} API Key`}
                        onClick={() => setShowKey((prev) => !prev)}
                        className={cn(SETTINGS_BTN_GHOST, SETTINGS_BTN_SM, 'absolute right-1 top-1 w-7 px-0')}
                      >
                        {showKey ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="prov-model" className="text-[13px] font-medium">模型名</label>
                  <div className="flex gap-2">
                    <input
                      id="prov-model"
                      spellCheck={false}
                      value={provider.model}
                      onChange={(e) => onUpdate(provider.id, { model: e.target.value })}
                      placeholder="例如 deepseek-v4.1-flash"
                      className={cn(SETTINGS_INPUT, 'flex-1 font-mono text-xs')}
                    />
                    <button type="button" disabled={currentModels?.loading} onClick={handleFetchModels} className={cn(SETTINGS_BTN, 'h-9 shrink-0')}>
                      {currentModels?.loading ? <LoaderCircleIcon size={14} className="animate-spin" /> : <DownloadIcon size={14} />}
                      {currentModels?.loading ? '拉取中…' : '拉取模型'}
                    </button>
                  </div>
                  {currentModels?.error && (
                    <span role="alert" className="flex items-start gap-1.5 break-words text-xs text-[var(--sp-bad)]">
                      <CircleAlertIcon size={14} className="mt-0.5 shrink-0" />
                      {currentModels.error}
                    </span>
                  )}
                  {currentModels && !currentModels.loading && !currentModels.error && currentModels.models.length > 0 && (
                    <>
                      <span className="text-xs text-[var(--sp-ink-3)]">已拉取 {currentModels.models.length} 个模型，点击选用</span>
                      <div className="mt-1 flex max-h-36 flex-wrap gap-1.5 overflow-auto">
                        {currentModels.models.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onUpdate(provider.id, { model: m.id })}
                            className={cn(
                              'h-[26px] rounded-[13px] border px-2.5 font-mono text-[11.5px] transition-colors',
                              m.id === provider.model
                                ? 'border-[var(--sp-primary)] bg-[var(--sp-primary-soft)] text-[var(--sp-primary-ink)]'
                                : 'border-[var(--sp-line-2)] bg-[var(--sp-surface)] text-[var(--sp-ink)] hover:border-[var(--sp-primary)] hover:bg-[var(--sp-primary-soft)] hover:text-[var(--sp-primary-ink)]',
                            )}
                          >
                            {m.id}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                {THINKING_PROTOCOLS.includes(provider.protocol) && (
                  <div className="flex items-center gap-3.5">
                    <div className="flex-1">
                      <b className="block text-[13px] font-medium">关闭思考</b>
                      <small className="text-xs text-[var(--sp-ink-3)]">
                        提交很多时模型不会陷入超长思考，直接输出周报
                        {provider.protocol === 'minimax' ? '（MiniMax M2 不支持，M3 起生效）' : ''}
                      </small>
                    </div>
                    <SettingsSwitch
                      checked={Boolean(provider.disableThinking)}
                      onCheckedChange={(checked) => onUpdate(provider.id, { disableThinking: checked })}
                      ariaLabel="关闭思考"
                    />
                  </div>
                )}

                <ProviderAdvancedSection
                  open={advOpen}
                  customHeaders={provider.customHeaders ?? ''}
                  customBody={provider.customBody ?? ''}
                  onToggle={() => setAdvOpen((prev) => !prev)}
                  onHeadersChange={(customHeaders) => onUpdate(provider.id, { customHeaders })}
                  onBodyChange={(customBody) => onUpdate(provider.id, { customBody })}
                />

                {extraConfigErr && (
                  <div role="alert" className="flex items-start gap-2 text-xs text-[var(--sp-bad)]">
                    <CircleAlertIcon size={15} className="mt-0.5 shrink-0" />
                    <span className="break-words">{extraConfigErr}</span>
                  </div>
                )}

                {testing ? (
                  <div className="flex items-start gap-2.5 rounded-[11px] bg-[var(--sp-primary-soft)] px-3.5 py-3 text-[13px] text-[var(--sp-primary-ink)]">
                    <LoaderCircleIcon size={16} className="mt-0.5 shrink-0 animate-spin" />
                    <div className="min-w-0 flex-1">
                      <b className="block font-semibold">正在测试连接…</b>
                      <small className="mt-0.5 block break-all font-mono text-xs opacity-90">{endpointPreview || '未填写接口地址'}</small>
                    </div>
                  </div>
                ) : visibleTestResult ? (
                  <div
                    role={visibleTestResult.state === 'bad' ? 'alert' : 'status'}
                    className={cn(
                      'flex items-start gap-2.5 rounded-[11px] px-3.5 py-3 text-[13px]',
                      visibleTestResult.state === 'ok' ? 'bg-[var(--sp-ok-soft)] text-[var(--sp-ok)]' : 'bg-[var(--sp-bad-soft)] text-[var(--sp-bad)]',
                    )}
                  >
                    {visibleTestResult.state === 'ok' ? <CircleCheckIcon size={16} className="mt-0.5 shrink-0" /> : <CircleXIcon size={16} className="mt-0.5 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <b className="block font-semibold">
                        {visibleTestResult.state === 'ok'
                          ? `连接正常${visibleTestResult.ms !== undefined ? ` · ${visibleTestResult.ms}ms` : ''}`
                          : '连接测试失败'}
                      </b>
                      <small className="mt-0.5 block break-all text-xs opacity-90">
                        实际测试请求（查询参数已隐藏）：{visibleTestResult.endpoint || endpointPreview || '无'}
                      </small>
                      <small className="mt-1 block select-text break-all font-mono text-xs opacity-90">{visibleTestResult.message}</small>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="flex items-center gap-2 border-t border-[var(--sp-line)] bg-[var(--sp-surface-2)] px-5 py-3.5">
                <button type="button" disabled={provider.builtin} title={provider.builtin ? '内置提供商不能删除' : '删除提供商'} onClick={handleDeleteClick} className={SETTINGS_BTN_DANGER}>
                  <TrashIcon size={14} />删除
                </button>
                <span className="flex-1" />
                <button type="button" disabled={testDisabled} onClick={() => onTest(provider.id)} className={SETTINGS_BTN}>
                  <ZapIcon size={14} />测试连接
                </button>
                {!isActive && (
                  <button type="button" onClick={() => onSetActive(provider.id)} className={SETTINGS_BTN}>设为在用</button>
                )}
                <button type="button" onClick={onClose} className={SETTINGS_BTN_PRIMARY}>完成</button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={provider ? `删除「${provider.name || '未命名提供商'}」？` : ''}
        description="保存配置后才会真正删除，之前可以点「放弃」恢复"
        confirmLabel="删除"
        onOpenChange={setConfirmDeleteOpen}
        onConfirm={() => {
          if (!provider) return;
          onDelete(provider.id);
          onClose();
        }}
      />
    </>
  );
}
