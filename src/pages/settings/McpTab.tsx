import { useEffect, useState, type RefObject } from 'react';
import {
  CircleAlertIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  KeyIcon,
  RefreshCwIcon,
  ServerIcon,
  TerminalIcon,
  TriangleAlertIcon,
  ZapIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import {
  MCP_CLIENTS,
  MCP_TOOLS_INFO,
  buildMcpSnippet,
  buildMcpUrl,
  formatRelativeTime,
  maskMcpToken,
  validateMcpPort,
  type McpClientId,
} from '@/lib/mcp';
import { fetchMcpLanIp, refreshMcpStatus } from '@/lib/mcp-bridge';
import { cn } from '@/lib/utils';
import { useMcpRuntimeStore } from '@/store/mcp-runtime';
import type { McpHost, McpSettings } from '@/types';
import {
  ConfirmDialog,
  ResultBanner,
  SETTINGS_BTN,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
  SettingsChip,
  SettingsSwitch,
  tileToneStyle,
} from './shared';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const HOST_OPTIONS: readonly [McpHost, string][] = [
  ['127.0.0.1', '只有本机'],
  ['0.0.0.0', '局域网'],
];

interface Props {
  draftMcp: McpSettings;
  savedMcp: McpSettings;
  portText: string;
  client: McpClientId;
  isDirty: boolean;
  portInputRef: RefObject<HTMLInputElement | null>;
  onToggle: (enabled: boolean) => void;
  onHostChange: (host: McpHost) => void;
  onPortChange: (portText: string) => void;
  onClientChange: (client: McpClientId) => void;
  onRegenerateToken: () => void;
  onCopySnippet: () => void;
}

export function McpTab({
  draftMcp,
  savedMcp,
  portText,
  client,
  isDirty,
  portInputRef,
  onToggle,
  onHostChange,
  onPortChange,
  onClientChange,
  onRegenerateToken,
  onCopySnippet,
}: Props) {
  const status = useMcpRuntimeStore((s) => s.status);
  const startError = useMcpRuntimeStore((s) => s.startError);
  const lanIp = useMcpRuntimeStore((s) => s.lanIp);
  const setLanIp = useMcpRuntimeStore((s) => s.setLanIp);

  const [showToken, setShowToken] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 停留在 MCP 标签页时立即拉取状态和局域网 IP，并每 5 秒轮询一次运行状态
  useEffect(() => {
    if (!isTauri) return;
    let active = true;

    const poll = () => {
      void refreshMcpStatus()
        .then(() => {
          if (active) setNowMs(Date.now());
        })
        .catch((error) => {
          console.error('[mcp] 查询运行状态失败:', error);
        });
    };

    poll();
    void fetchMcpLanIp()
      .then((ip) => {
        if (active) setLanIp(ip);
      })
      .catch((error) => {
        console.error('[mcp] 获取局域网 IP 失败:', error);
      });

    const timer = window.setInterval(poll, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [setLanIp]);

  const portErr = validateMcpPort(portText, draftMcp.enabled);
  const savedUrl =
    status?.running && status.url
      ? status.url
      : buildMcpUrl(savedMcp.host, savedMcp.port, lanIp);

  const tokenShown = showToken ? draftMcp.token : maskMcpToken(draftMcp.token);
  const snippetToken = showToken && savedMcp.token ? savedMcp.token : '••••••••••••';
  const snippet = buildMcpSnippet(client, savedUrl, snippetToken);

  const copyToken = () => {
    if (!draftMcp.token) return;
    navigator.clipboard.writeText(draftMcp.token).then(
      () => toast.success('已复制 访问令牌'),
      () => toast.error('复制失败', { description: '没有允许读写剪贴板' }),
    );
  };

  return (
    <div className="flex max-w-[820px] flex-col gap-4">
      {/* 卡片 1：服务 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(4)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <ServerIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">服务</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              随应用启动；应用关闭后服务也会停止
            </small>
          </div>
        </div>

        <div className="flex items-center gap-3.5 pb-3.5">
          <div className="flex-1">
            <b className="block text-[13px] font-medium text-[var(--sp-ink)]">启用 MCP 服务</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              {draftMcp.enabled ? '编程工具可以连接下面的地址' : '已关闭，编程工具无法连接'}
            </small>
          </div>
          <SettingsSwitch
            checked={draftMcp.enabled}
            onCheckedChange={onToggle}
            ariaLabel="启用 MCP 服务"
          />
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-3 rounded-[11px] border border-[var(--sp-line)] bg-[var(--sp-surface-2)] px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <b className="block text-[13px] font-medium text-[var(--sp-ink)]">服务地址</b>
            <small
              data-mcp-url
              className="block truncate font-mono text-xs text-[var(--sp-ink-3)]"
            >
              {savedUrl}
            </small>
          </div>
          {startError ? (
            <SettingsChip tone="bad">启动失败</SettingsChip>
          ) : status?.running ? (
            <SettingsChip tone="ok">运行中</SettingsChip>
          ) : (
            <SettingsChip>已停止</SettingsChip>
          )}
          {status?.running && status.lastCall && (
            <span className="text-xs text-[var(--sp-ink-3)]">
              最近调用：{status.lastCall.client} · {status.lastCall.tool} ·{' '}
              {formatRelativeTime(status.lastCall.at, nowMs)}
            </span>
          )}
        </div>

        {startError && (
          <ResultBanner
            result={{
              state: 'bad',
              title: 'MCP 服务启动失败',
              desc: startError,
            }}
          />
        )}

        <div className="mt-4 grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-[var(--sp-ink)]">允许谁连接</span>
            <div className="inline-flex w-max gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
              {HOST_OPTIONS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={!draftMcp.enabled}
                  onClick={() => onHostChange(value)}
                  className={cn(
                    'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-50',
                    draftMcp.host === value
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                      : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {draftMcp.host === '0.0.0.0' ? (
              <div className="mt-1 flex items-start gap-2 rounded-[10px] bg-[var(--sp-warn-soft)] px-3 py-2.5 text-xs text-[var(--sp-warn)]">
                <TriangleAlertIcon size={14} className="mt-0.5 shrink-0" />
                <span>
                  同一网络里的其他电脑拿到令牌就能读取你的提交记录。只在需要从别的电脑连接时开启。
                </span>
              </div>
            ) : (
              <span className="text-xs text-[var(--sp-ink-3)]">
                只监听 127.0.0.1，其他电脑连不上
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="mcp-port-input" className="text-[13px] font-medium text-[var(--sp-ink)]">
              端口
            </label>
            <input
              ref={portInputRef}
              id="mcp-port-input"
              inputMode="numeric"
              spellCheck={false}
              disabled={!draftMcp.enabled}
              value={portText}
              onChange={(e) => onPortChange(e.target.value)}
              className={cn(
                SETTINGS_INPUT,
                'font-mono text-xs',
                portErr && SETTINGS_INPUT_ERR,
              )}
            />
            {portErr ? (
              <span
                data-mcp-port-error
                role="alert"
                className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]"
              >
                <CircleAlertIcon size={14} className="shrink-0" />
                {portErr}
              </span>
            ) : (
              <span className="text-xs text-[var(--sp-ink-3)]">
                端口被占用时，保存会提示换一个
              </span>
            )}
          </div>
        </div>

        {isDirty && (
          <div className="mt-3 flex items-start gap-2 rounded-[10px] bg-[var(--sp-warn-soft)] px-3 py-2.5 text-xs text-[var(--sp-warn)]">
            <InfoIcon size={14} className="mt-0.5 shrink-0" />
            <span>保存后服务按新设置重启，已连接的编程工具需要更新地址或令牌。</span>
          </div>
        )}
      </section>

      {/* 卡片 2：访问令牌 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(2)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <KeyIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">访问令牌</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              编程工具每次请求都要带上，没有令牌的请求会被拒绝
            </small>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            readOnly
            aria-label="访问令牌"
            value={tokenShown}
            placeholder="启用服务后自动生成"
            className={cn(SETTINGS_INPUT, 'flex-1 font-mono text-xs')}
          />
          <button
            type="button"
            disabled={!draftMcp.token}
            aria-label={showToken ? '隐藏令牌' : '显示令牌'}
            onClick={() => setShowToken((v) => !v)}
            className={cn(SETTINGS_BTN, 'h-9 w-9 shrink-0 px-0')}
          >
            {showToken ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
          </button>
          <button
            type="button"
            disabled={!draftMcp.token}
            onClick={copyToken}
            className={cn(SETTINGS_BTN, 'h-9 shrink-0')}
          >
            <CopyIcon size={14} />
            复制
          </button>
          <button
            type="button"
            disabled={!draftMcp.enabled}
            onClick={() => setConfirmResetOpen(true)}
            className={cn(SETTINGS_BTN, 'h-9 shrink-0')}
          >
            <RefreshCwIcon size={14} />
            重新生成
          </button>
        </div>

        <span className="mt-2 block text-xs text-[var(--sp-ink-3)]">
          令牌泄露后点「重新生成」，旧令牌保存后立即失效
        </span>
      </section>

      {/* 卡片 3：接入编程工具 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(0)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <TerminalIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">接入编程工具</b>
            <small className="text-xs text-[var(--sp-ink-3)]">{snippet.where}</small>
          </div>
        </div>

        <div className="inline-flex gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
          {MCP_CLIENTS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onClientChange(value)}
              className={cn(
                'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-all',
                client === value
                  ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                  : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          data-mcp-snippet
          className="relative mt-3 rounded-[12px] border border-[var(--sp-line)] bg-[var(--sp-surface-2)] py-3.5 pl-4 pr-[92px] font-mono text-xs leading-[1.7] whitespace-pre-wrap break-all text-[var(--sp-ink)]"
        >
          {snippet.text}
          <button
            type="button"
            disabled={!savedMcp.enabled || !savedMcp.token}
            onClick={onCopySnippet}
            className={cn(SETTINGS_BTN, SETTINGS_BTN_SM, 'absolute right-2.5 top-2.5')}
          >
            <CopyIcon size={13} />
            复制
          </button>
        </div>

        <span className="mt-2 block text-xs text-[var(--sp-ink-3)]">
          {savedMcp.enabled
            ? '复制的内容带完整令牌。接入后对编程工具说「用 weekly-reporter 写本周周报并存回软件」即可'
            : '服务已停止，启用并保存后再复制'}
        </span>
      </section>

      {/* 卡片 4：提供的工具 */}
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(5)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <ZapIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">提供的工具</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              共 {MCP_TOOLS_INFO.length} 个工具：只有 save_report 会写入，且只新增历史周报；其余全部只读，不修改项目、模板和配置，也不会把模型 API Key 交给编程工具
            </small>
          </div>
          <SettingsChip className="ml-auto">共 {MCP_TOOLS_INFO.length} 个</SettingsChip>
        </div>

        <div className="flex flex-col">
          {MCP_TOOLS_INFO.map(([name, args, desc]) => (
            <div
              key={name}
              className="sp-mcp-tool-row grid grid-cols-[220px_1fr] gap-3 border-t border-[var(--sp-line)] py-2.5 text-[13px] first:border-t-0"
            >
              <div className="min-w-0">
                <b className="break-words font-mono text-xs font-medium text-[var(--sp-primary-ink)]">
                  {name}
                </b>
                {args && (
                  <small className="mt-0.5 block break-words font-mono text-[11.5px] text-[var(--sp-ink-3)]">
                    {args}
                  </small>
                )}
              </div>
              <span className="text-[var(--sp-ink)]">{desc}</span>
            </div>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={confirmResetOpen}
        title="重新生成访问令牌？"
        description="保存后旧令牌立即失效，已接入的编程工具要换成新令牌才能连接。"
        confirmLabel="重新生成"
        danger
        onOpenChange={setConfirmResetOpen}
        onConfirm={() => {
          onRegenerateToken();
          setShowToken(true);
          toast.info('已生成新令牌', { description: '保存后生效' });
        }}
      />
    </div>
  );
}
