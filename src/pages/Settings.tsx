import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircleIcon, SearchIcon, XIcon } from '@animateicons/react/lucide';
import { GlideHighlight } from '@/components/ui/glide-highlight';
import { toast } from '@/components/ui/toaster';
import { useAddProjects } from '@/components/AddProjectsDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { countProjectStatus } from '@/lib/projects';
import {
  MCP_CLIENTS,
  buildMcpSnippet,
  buildMcpUrl,
  generateMcpToken,
  validateMcpPort,
  type McpClientId,
} from '@/lib/mcp';
import { applyMcpSettings } from '@/lib/mcp-bridge';
import {
  DEFAULT_BACKUP_SETTINGS,
  formatBackupIntervalLabel,
  validateBackupRetainCount,
} from '@/lib/backup';
import { cleanupExcessAutoBackups } from '@/lib/backup-service';
import { createProvider, validateProvider } from '@/lib/provider-config';
import { DEFAULT_PROXY_URL, activeProxy, validateProxyUrl } from '@/lib/proxy';
import { cn } from '@/lib/utils';
import { CUSTOM_TEMPLATE_ID, PROMPT_TEMPLATES, useAppStore } from '@/store';
import { useMcpRuntimeStore } from '@/store/mcp-runtime';
import { useSettingsGuardStore } from '@/store/settings-guard';
import type { ModelProvider } from '@/types';
import { AboutTab } from './settings/AboutTab';
import { AutoGenerateTab } from './settings/AutoGenerateTab';
import { BackupTab } from './settings/BackupTab';
import { GeneralTab } from './settings/GeneralTab';
import { McpTab } from './settings/McpTab';
import { ModelsTab } from './settings/ModelsTab';
import { NotionTab } from './settings/NotionTab';
import { ProjectsTab } from './settings/ProjectsTab';
import { PromptsTab } from './settings/PromptsTab';
import { ProviderDrawer } from './settings/ProviderDrawer';
import { ProxyTab } from './settings/ProxyTab';
import { ALL_SETTINGS_TABS, SettingsHeaderActions } from './settings/SettingsHeaderActions';
import { useSettingsActions } from './settings/useSettingsActions';
import { WEEK_LABELS } from '@/lib/agent/settings-validation';
import {
  SETTINGS_BTN,
  SETTINGS_BTN_GHOST,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_DIALOG_CONTENT,
  type SettingsTabId,
  computeDirtySections,
  jsonObjectError,
} from './settings/shared';

function previewThemeOnDocument(theme: 'light' | 'dark' | 'system') {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && prefersDark));
}

export default function SettingsPage({
  onClose,
  initialTab,
}: {
  onClose?: () => void;
  initialTab?: SettingsTabId;
} = {}) {
  const visibleTabs = ALL_SETTINGS_TABS;
  const { settings, updateSettings, projects, updateProject, removeProject, restoreProject } = useAppStore();
  const { pendingLeaveTo, pendingUpdateCheck, setDirtySections, clearLeaveRequest, consumeUpdateCheck } =
    useSettingsGuardStore();

  const [tab, setTab] = useState<SettingsTabId>(initialTab ?? 'projects');
  const [navSearch, setNavSearch] = useState('');
  const [localSettings, setLocalSettings] = useState(settings);
  const [mcpPortText, setMcpPortText] = useState(() => String(settings.mcp.port));
  const [mcpClient, setMcpClient] = useState<McpClientId>('claude');
  const [backupRetainText, setBackupRetainText] = useState(() =>
    String((settings.backup ?? DEFAULT_BACKUP_SETTINGS).retainCount),
  );
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupListRefreshKey, setBackupListRefreshKey] = useState(0);
  const [backupActionSignal, setBackupActionSignal] = useState<{
    type: 'backup-now' | 'import';
    seq: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [externalEditProjectId, setExternalEditProjectId] = useState<string | null>(null);
  const [drawerProviderId, setDrawerProviderId] = useState<string | null>(null);
  const [drawerForceAdvanced, setDrawerForceAdvanced] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [tplEditing, setTplEditing] = useState(false);
  const [newTplRequestId, setNewTplRequestId] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const proxyInputRef = useRef<HTMLInputElement>(null);
  const mcpPortInputRef = useRef<HTMLInputElement>(null);
  const backupRetainInputRef = useRef<HTMLInputElement>(null);
  const mcpLanIp = useMcpRuntimeStore((s) => s.lanIp);
  const mcpStatus = useMcpRuntimeStore((s) => s.status);

  useEffect(() => {
    setLocalSettings(settings);
    setMcpPortText(String(settings.mcp.port));
    setBackupRetainText(String((settings.backup ?? DEFAULT_BACKUP_SETTINGS).retainCount));
  }, [settings]);

  const openAboutTab = useCallback(() => {
    setTab('about');
    setDrawerProviderId(null);
  }, []);

  const actions = useSettingsActions(localSettings, proxyInputRef, openAboutTab);

  const dirtyMap = useMemo(() => {
    const base = computeDirtySections(localSettings, settings);
    const savedRetain = (settings.backup ?? DEFAULT_BACKUP_SETTINGS).retainCount;
    return {
      ...base,
      mcp: base.mcp || mcpPortText.trim() !== String(settings.mcp.port),
      backup: base.backup || backupRetainText.trim() !== String(savedRetain),
    };
  }, [localSettings, settings, mcpPortText, backupRetainText]);
  const dirtyTabs = useMemo(() => visibleTabs.filter((t) => dirtyMap[t.id]), [visibleTabs, dirtyMap]);
  const dirtyLabels = useMemo(() => dirtyTabs.map((t) => t.label), [dirtyTabs]);
  const isDirty = dirtyTabs.length > 0;

  useEffect(() => {
    setDirtySections(dirtyLabels);
    return () => {
      setDirtySections([]);
      clearLeaveRequest();
    };
  }, [dirtyLabels, setDirtySections, clearLeaveRequest]);

  const { addProjects, scanning, addProjectsDialog } = useAddProjects({
    onSingleAdded: (project) => setExternalEditProjectId(project.id),
  });

  const switchTab = useCallback(
    (nextTab: SettingsTabId) => {
      if (tplEditing && nextTab !== 'prompts') {
        toast.warning('模板还在编辑中', { description: '先保存或取消，再切换分区' });
        return;
      }
      setTab(nextTab);
      setDrawerProviderId(null);
      setDrawerForceAdvanced(false);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    },
    [tplEditing],
  );

  // 响应侧栏「检查更新」快捷入口：切到关于与更新分区并立即检查
  useEffect(() => {
    if (!pendingUpdateCheck) return;
    consumeUpdateCheck();
    if (tplEditing) {
      toast.warning('模板还在编辑中', { description: '先保存或取消，再检查更新' });
      return;
    }
    void actions.handleCheckUpdate();
  }, [pendingUpdateCheck, consumeUpdateCheck, tplEditing, actions]);

  const updateProvider = (id: string, patch: Partial<ModelProvider>) => {
    setLocalSettings((prev) => ({
      ...prev,
      providers: prev.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const handleSelectPreset = (presetId: string) => {
    const provider = createProvider(presetId);
    setLocalSettings((prev) => ({
      ...prev,
      providers: [...prev.providers, provider],
      activeProviderId: prev.activeProviderId || provider.id,
    }));
    setDrawerProviderId(provider.id);
    setDrawerForceAdvanced(Boolean(provider.customHeaders));
    toast.info(`已添加「${provider.name}」`, { description: '填写 API Key 和模型后测试连接' });
  };

  const handleImportProviders = (imported: ModelProvider[]) => {
    setLocalSettings((prev) => ({
      ...prev,
      providers: [...prev.providers, ...imported],
      activeProviderId: imported[0].id,
    }));
    toast.success(`已导入 ${imported.length} 个提供商`, {
      description: '首个导入提供商已设为在用，保存配置后生效',
    });
  };

  const handleSetActiveProvider = (id: string) => {
    const target = localSettings.providers.find((p) => p.id === id);
    setLocalSettings((prev) => ({ ...prev, activeProviderId: id }));
    if (target) {
      toast.info(`「${target.name || '未命名提供商'}」设为在用`, { description: '保存配置后，生成周报会用它' });
    }
  };

  const handleDeleteProvider = (id: string) => {
    const target = localSettings.providers.find((p) => p.id === id);
    setLocalSettings((prev) => {
      const nextProviders = prev.providers.filter((p) => p.id !== id);
      const nextActive = prev.activeProviderId === id ? nextProviders[0]?.id ?? '' : prev.activeProviderId;
      const nextVision = prev.visionProviderId === id ? undefined : prev.visionProviderId;
      return { ...prev, providers: nextProviders, activeProviderId: nextActive, visionProviderId: nextVision };
    });
    if (target) {
      toast.success(`已删除「${target.name || '未命名提供商'}」`, { description: '保存配置后生效' });
    }
  };

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (localSettings.proxyEnabled) {
      const pErr = validateProxyUrl(localSettings.proxyUrl);
      if (pErr) {
        setTab('proxy');
        setDrawerProviderId(null);
        actions.setProxyTouched(true);
        requestAnimationFrame(() => proxyInputRef.current?.focus());
        toast.error('配置没有保存', { description: `网络代理：${pErr}` });
        return false;
      }
    }

    const mcpPortErr = validateMcpPort(mcpPortText, localSettings.mcp.enabled);
    if (mcpPortErr) {
      setTab('mcp');
      setDrawerProviderId(null);
      requestAnimationFrame(() => mcpPortInputRef.current?.focus());
      toast.error('配置没有保存', { description: `MCP 服务：${mcpPortErr}` });
      return false;
    }

    const backupRetainErr = validateBackupRetainCount(backupRetainText);
    if (backupRetainErr) {
      setTab('backup');
      setDrawerProviderId(null);
      requestAnimationFrame(() => backupRetainInputRef.current?.focus());
      toast.error('配置没有保存', { description: `数据备份：${backupRetainErr}` });
      return false;
    }

    for (const provider of localSettings.providers) {
      if (!provider.name.trim()) {
        setTab('models');
        setDrawerProviderId(provider.id);
        setDrawerForceAdvanced(false);
        toast.error('配置没有保存', { description: '有提供商没有填写名称' });
        return false;
      }
      if (jsonObjectError(provider.customHeaders) || jsonObjectError(provider.customBody)) {
        setTab('models');
        setDrawerProviderId(provider.id);
        setDrawerForceAdvanced(true);
        toast.error('配置没有保存', { description: `「${provider.name}」的高级设置 JSON 格式不对` });
        return false;
      }
      try {
        validateProvider(provider, false);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        setTab('models');
        setDrawerProviderId(provider.id);
        setDrawerForceAdvanced(/请求头|请求体|额外.*参数|认证|鉴权/.test(msg));
        toast.error('配置没有保存', { description: `「${provider.name}」：${msg}` });
        return false;
      }
    }

    const parsedMcpPort =
      validateMcpPort(mcpPortText, true) === null
        ? Number(mcpPortText.trim())
        : settings.mcp.port;
    const nextMcp = {
      ...localSettings.mcp,
      port: parsedMcpPort,
      token:
        localSettings.mcp.enabled && !localSettings.mcp.token
          ? generateMcpToken()
          : localSettings.mcp.token,
    };
    const parsedBackupRetain = Number(backupRetainText.trim());
    const nextBackup = {
      ...(localSettings.backup ?? DEFAULT_BACKUP_SETTINGS),
      retainCount: parsedBackupRetain,
    };
    const nextSettings = {
      ...localSettings,
      mcp: nextMcp,
      backup: nextBackup,
    };
    const mcpChanged = dirtyMap.mcp;
    const backupRetainDecreased =
      dirtyMap.backup &&
      parsedBackupRetain < (settings.backup ?? DEFAULT_BACKUP_SETTINGS).retainCount;

    const changedNames = dirtyLabels.join('、');
    setSaving(true);
    try {
      updateSettings(nextSettings);
      if (mcpChanged) {
        const res = await applyMcpSettings(nextSettings.mcp);
        if (!res.ok) {
          setTab('mcp');
          setDrawerProviderId(null);
          return false;
        }
      }
      if (backupRetainDecreased) {
        await cleanupExcessAutoBackups(parsedBackupRetain).catch((error) => {
          console.error('[backup] 保存后清理多余自动备份失败:', error);
        });
        setBackupListRefreshKey((n) => n + 1);
      }
      toast.success('配置已保存', { description: changedNames || undefined });
      return true;
    } finally {
      setSaving(false);
    }
  }, [
    localSettings,
    settings,
    mcpPortText,
    backupRetainText,
    dirtyMap.mcp,
    dirtyMap.backup,
    dirtyLabels,
    updateSettings,
    actions,
  ]);

  const handleDiscard = useCallback(() => {
    const count = dirtyTabs.length;
    setLocalSettings(settings);
    setMcpPortText(String(settings.mcp.port));
    setBackupRetainText(String((settings.backup ?? DEFAULT_BACKUP_SETTINGS).retainCount));
    setTplEditing(false);
    setDrawerProviderId(null);
    setDrawerForceAdvanced(false);
    actions.resetTransientResults();
    previewThemeOnDocument(settings.theme || 'system');
    toast.info(`已放弃 ${count} 个分区的更改`);
  }, [dirtyTabs.length, settings, actions]);

  const handleCopyMcpSnippet = useCallback(() => {
    if (!settings.mcp.enabled || !settings.mcp.token) return;
    const savedUrl =
      mcpStatus?.running && mcpStatus.url
        ? mcpStatus.url
        : buildMcpUrl(settings.mcp.host, settings.mcp.port, mcpLanIp);
    const snippet = buildMcpSnippet(mcpClient, savedUrl, settings.mcp.token);
    const clientLabel = MCP_CLIENTS.find(([id]) => id === mcpClient)?.[1] ?? mcpClient;
    navigator.clipboard.writeText(snippet.text).then(
      () => toast.success(`已复制 ${clientLabel} 接入配置`),
      () => toast.error('复制失败', { description: '没有允许读写剪贴板' }),
    );
  }, [settings.mcp, mcpStatus, mcpLanIp, mcpClient]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty && !saving) void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDirty, saving, handleSave]);

  const projectCounts = useMemo(() => countProjectStatus(projects), [projects]);
  const templateCount =
    PROMPT_TEMPLATES.length +
    (localSettings.customTemplates?.length ?? 0) +
    (localSettings.promptTemplateId === CUSTOM_TEMPLATE_ID ? 1 : 0);

  const tabMeta = (id: SettingsTabId): string => {
    if (id === 'projects') return `${projectCounts.enabled}/${projectCounts.total}`;
    if (id === 'models') return String(localSettings.providers.length);
    if (id === 'prompts') return String(templateCount);
    if (id === 'auto') {
      return localSettings.autoGenerate
        ? `${WEEK_LABELS[localSettings.autoGenerateDay] ?? '周五'} ${localSettings.autoGenerateTime}`
        : '关闭';
    }
    if (id === 'notion') return localSettings.notionAutoSync ? '自动' : '手动';
    if (id === 'proxy') return localSettings.proxyEnabled ? '开启' : '关闭';
    if (id === 'mcp') return localSettings.mcp.enabled ? `端口 ${mcpPortText.trim() || localSettings.mcp.port}` : '关闭';
    if (id === 'backup') {
      const cfg = localSettings.backup ?? DEFAULT_BACKUP_SETTINGS;
      return formatBackupIntervalLabel(cfg.intervalHours);
    }
    if (id === 'general') {
      return { light: '浅色', dark: '深色', system: '跟随系统' }[localSettings.theme || 'system'];
    }
    return `v${actions.version || __APP_VERSION__}`;
  };

  const filteredTabs = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return visibleTabs;
    return visibleTabs.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q),
    );
  }, [visibleTabs, navSearch]);

  const currentTabDef = visibleTabs.find((t) => t.id === tab) ?? visibleTabs[0];
  const drawerProvider = localSettings.providers.find((p) => p.id === drawerProviderId) ?? null;

  return (
    <div
      data-settings-page
      className="relative flex h-full min-w-0 overflow-hidden bg-[var(--sp-bg)] text-[var(--sp-ink)]"
    >
      {/* 左侧竖排分区导航：1:1 对齐 Kettu 柔和浅灰底 + 滑行高亮 + 柔和选中块 */}
      <nav
        role="tablist"
        aria-orientation="vertical"
        aria-label="系统配置分区"
        className="flex w-[228px] shrink-0 flex-col gap-1 overflow-y-auto overflow-x-hidden bg-[var(--ag-sunken)] px-3 pb-3 pt-4 max-[960px]:w-[192px]"
      >
        <div className="px-2 pb-2 text-[14px] font-semibold tracking-[-0.01em] text-[var(--ag-ink-strong)]">
          设置
        </div>

        <div className="mb-2 flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-surface)] px-2.5 text-[var(--ag-ink3)] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-shadow focus-within:border-[var(--ag-hair-strong)] focus-within:shadow-[var(--sp-ring)]">
          <SearchIcon size={13} className="shrink-0" />
          <input
            type="text"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            placeholder="搜索设置"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--ag-ink-strong)] outline-none placeholder:text-[var(--ag-ink3)]"
          />
          {navSearch && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setNavSearch('')}
              className="grid h-4 w-4 place-items-center rounded text-[var(--ag-ink3)] hover:text-[var(--ag-ink-strong)]"
            >
              <XIcon size={11} />
            </button>
          )}
        </div>

        <GlideHighlight vertical className="gap-0.5">
          {filteredTabs.map((item, idx) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const meta = tabMeta(item.id);
            const showGroupTitle = !navSearch.trim() && (idx === 0 || filteredTabs[idx - 1].group !== item.group);
            return (
              <div key={item.id} className="flex flex-col">
                {showGroupTitle && (
                  <div
                    className={cn(
                      'px-2.5 pb-1 text-[11px] font-medium tracking-[0.01em] text-[var(--ag-ink3)]',
                      idx === 0 ? 'pt-0.5' : 'mt-3 pt-1',
                    )}
                  >
                    {item.group}
                  </div>
                )}
                <button
                  type="button"
                  role="tab"
                  data-glide-item={!active ? '' : undefined}
                  data-settings-tab={item.id}
                  aria-selected={active}
                  title={`${item.label} · ${meta}`}
                  onClick={() => switchTab(item.id)}
                  className={cn(
                    'relative z-10 flex h-[31px] w-full shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[8px] px-2.5 text-left text-[12.5px] transition-colors',
                    active
                      ? 'bg-[var(--ag-selected)] font-medium text-[var(--ag-ink-strong)]'
                      : 'text-[var(--ag-ink2)] hover:text-[var(--ag-ink-strong)]',
                  )}
                >
                  <Icon size={14} className="shrink-0 opacity-80" />
                  <span className="min-w-0 truncate">{item.label}</span>
                  <span
                    data-tab-meta
                    className={cn(
                      'ml-auto max-w-[68px] shrink-0 truncate text-[11px] tabular-nums',
                      active ? 'text-[var(--ag-ink2)]' : 'text-[var(--ag-ink3)]',
                    )}
                  >
                    {meta}
                  </span>
                  {dirtyMap[item.id] && (
                    <span data-tab-dirty title="有未保存的更改" className="h-[6px] w-[6px] shrink-0 rounded-full bg-[var(--ag-canopy)]" />
                  )}
                </button>
              </div>
            );
          })}
          {filteredTabs.length === 0 && (
            <div className="px-2.5 py-6 text-center text-xs text-[var(--ag-ink3)]">
              没有匹配的设置项
            </div>
          )}
        </GlideHighlight>
      </nav>

      {/* 右侧内容区：1:1 对齐 Kettu 纯白通透画布（无顶栏横线割裂） */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--ag-surface)]">
        {onClose && (
          <button
            type="button"
            data-settings-close
            aria-label="关闭设置"
            title="关闭设置 (Esc)"
            onClick={onClose}
            className="absolute right-4 top-3.5 z-20 grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink3)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
          >
            <XIcon size={15} />
          </button>
        )}

        {/* 顶部固定页头：全部分区共享，不随下方列表滚动 */}
        <div
          className={cn(
            'shrink-0 bg-[var(--ag-surface)] pt-6',
            tab === 'prompts' ? 'px-7 pb-3.5' : 'px-9 pb-4',
          )}
        >
          <header
            className={cn(
              'mx-auto flex w-full flex-wrap items-end justify-between gap-4 pr-8',
              tab === 'prompts' ? 'max-w-[920px]' : 'max-w-[760px]',
            )}
          >
            <div className="min-w-[200px] flex-1">
              <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--ag-ink-strong)]">
                {currentTabDef.label}
              </h1>
              <p className="mt-1 text-[12.5px] text-[var(--ag-ink2)]">{currentTabDef.subtitle}</p>
            </div>
            <div data-head-actions className="flex shrink-0 flex-wrap items-center gap-2">
              <SettingsHeaderActions
                tab={tab}
                scanning={scanning}
                notionRunning={actions.notionTest?.state === 'run'}
                proxyEnabled={localSettings.proxyEnabled}
                proxyRunning={actions.proxyTest?.state === 'run'}
                mcpCopyDisabled={!settings.mcp.enabled || !settings.mcp.token}
                backupBusy={backupBusy}
                updateState={actions.updateState.state}
                onAddProjects={addProjects}
                onOpenImport={() => setImportOpen(true)}
                onOpenPreset={() => setPresetOpen(true)}
                onNewTemplate={() => setNewTplRequestId((n) => n + 1)}
                onVerifyNotion={actions.handleVerifyNotion}
                onTestProxy={actions.handleTestProxy}
                onCopyMcp={handleCopyMcpSnippet}
                onBackupNow={() => setBackupActionSignal((prev) => ({ type: 'backup-now', seq: (prev?.seq ?? 0) + 1 }))}
                onImportBackup={() => setBackupActionSignal((prev) => ({ type: 'import', seq: (prev?.seq ?? 0) + 1 }))}
                onCheckUpdate={actions.handleCheckUpdate}
              />
            </div>
          </header>
        </div>

        {/* 下方独立滚动内容区（prompts 与 projects 由内部做局部滚动，其余分区整体局部滚动） */}
        <div
          ref={scrollRef}
          className={cn(
            'sp-content-scroll min-h-0 flex-1 bg-[var(--ag-surface)]',
            tab === 'prompts'
              ? 'flex flex-col overflow-hidden px-7 pb-5'
              : tab === 'projects'
                ? 'flex flex-col overflow-hidden px-9 pb-4'
                : 'overflow-y-auto px-9 pb-[100px] pt-1',
          )}
        >
          <div
            key={tab}
            className={cn(
              'ag-rise mx-auto w-full',
              tab === 'prompts'
                ? 'flex min-h-0 flex-1 flex-col max-w-[920px]'
                : tab === 'projects'
                  ? 'flex min-h-0 flex-1 flex-col max-w-[760px]'
                  : 'max-w-[760px]',
            )}
          >
        {tab === 'projects' && (
          <ProjectsTab
            projects={projects}
            authorName={localSettings.authorName}
            onAuthorNameChange={(authorName) => setLocalSettings((prev) => ({ ...prev, authorName }))}
            onUpdateProject={updateProject}
            onRemoveProject={removeProject}
            onRestoreProject={restoreProject}
            onAddProjects={addProjects}
            scanning={scanning}
            externalEditProjectId={externalEditProjectId}
            onExternalEditHandled={() => setExternalEditProjectId(null)}
          />
        )}
        {tab === 'models' && (
          <ModelsTab
            providers={localSettings.providers}
            activeProviderId={localSettings.activeProviderId}
            visionProviderId={localSettings.visionProviderId}
            visionModel={localSettings.visionModel}
            isDirty={dirtyMap.models}
            proxyUrl={activeProxy(localSettings)}
            testingProviderId={actions.testingProviderId}
            testResults={actions.providerTestResults}
            presetOpen={presetOpen}
            onPresetOpenChange={setPresetOpen}
            importOpen={importOpen}
            onImportOpenChange={setImportOpen}
            onOpenProvider={(id) => { setDrawerProviderId(id); setDrawerForceAdvanced(false); }}
            onSelectPreset={handleSelectPreset}
            onImportProviders={handleImportProviders}
            onSetActive={handleSetActiveProvider}
            onVisionProviderChange={(visionProviderId) =>
              setLocalSettings((prev) => ({ ...prev, visionProviderId }))
            }
            onVisionModelChange={(visionModel) =>
              setLocalSettings((prev) => ({ ...prev, visionModel }))
            }
            onTestProvider={actions.handleTestConnection}
          />
        )}
        {tab === 'prompts' && (
          <PromptsTab
            settings={localSettings}
            onSettingsChange={setLocalSettings}
            editing={tplEditing}
            onEditingChange={setTplEditing}
            newDialogRequestId={newTplRequestId}
          />
        )}
        {tab === 'auto' && (
          <AutoGenerateTab
            autoGenerate={localSettings.autoGenerate}
            autoGenerateDay={localSettings.autoGenerateDay}
            autoGenerateTime={localSettings.autoGenerateTime}
            onToggle={(autoGenerate) => setLocalSettings((prev) => ({ ...prev, autoGenerate }))}
            onDayChange={(autoGenerateDay) => setLocalSettings((prev) => ({ ...prev, autoGenerateDay }))}
            onTimeChange={(autoGenerateTime) => setLocalSettings((prev) => ({ ...prev, autoGenerateTime }))}
          />
        )}
        {tab === 'notion' && (
          <NotionTab
            settings={localSettings}
            testResult={actions.notionTest}
            onChange={(patch) => {
              if ('notionApiKey' in patch || 'notionParentPageId' in patch) actions.setNotionTest(null);
              setLocalSettings((prev) => ({ ...prev, ...patch }));
            }}
            onVerify={actions.handleVerifyNotion}
          />
        )}
        {tab === 'proxy' && (
          <ProxyTab
            proxyEnabled={localSettings.proxyEnabled}
            proxyUrl={localSettings.proxyUrl}
            touched={actions.proxyTouched}
            testResult={actions.proxyTest}
            inputRef={proxyInputRef}
            onToggle={(checked) => {
              actions.setProxyTest(null);
              setLocalSettings((prev) => ({
                ...prev,
                proxyEnabled: checked,
                proxyUrl: checked && !prev.proxyUrl.trim() ? DEFAULT_PROXY_URL : prev.proxyUrl,
              }));
            }}
            onUrlChange={(proxyUrl) => {
              actions.setProxyTouched(true);
              actions.setProxyTest(null);
              setLocalSettings((prev) => ({ ...prev, proxyUrl }));
            }}
            onResetDefault={() => {
              actions.setProxyTouched(true);
              actions.setProxyTest(null);
              setLocalSettings((prev) => ({ ...prev, proxyUrl: DEFAULT_PROXY_URL }));
            }}
            onTest={actions.handleTestProxy}
          />
        )}
        {tab === 'mcp' && (
          <McpTab
            draftMcp={localSettings.mcp}
            savedMcp={settings.mcp}
            portText={mcpPortText}
            client={mcpClient}
            isDirty={dirtyMap.mcp}
            portInputRef={mcpPortInputRef}
            onToggle={(enabled) => {
              setLocalSettings((prev) => ({
                ...prev,
                mcp: {
                  ...prev.mcp,
                  enabled,
                  token: enabled && !prev.mcp.token ? generateMcpToken() : prev.mcp.token,
                },
              }));
            }}
            onHostChange={(host) => {
              setLocalSettings((prev) => ({
                ...prev,
                mcp: { ...prev.mcp, host },
              }));
            }}
            onPortChange={(text) => {
              setMcpPortText(text);
              if (validateMcpPort(text, true) === null) {
                const port = Number(text.trim());
                setLocalSettings((prev) => ({
                  ...prev,
                  mcp: { ...prev.mcp, port },
                }));
              }
            }}
            onClientChange={setMcpClient}
            onRegenerateToken={() => {
              setLocalSettings((prev) => ({
                ...prev,
                mcp: { ...prev.mcp, token: generateMcpToken() },
              }));
            }}
            onCopySnippet={handleCopyMcpSnippet}
          />
        )}
        {tab === 'backup' && (
          <BackupTab
            draftBackup={localSettings.backup ?? DEFAULT_BACKUP_SETTINGS}
            retainText={backupRetainText}
            isDirty={dirtyMap.backup}
            retainInputRef={backupRetainInputRef}
            busy={backupBusy}
            onBusyChange={setBackupBusy}
            listRefreshKey={backupListRefreshKey}
            actionSignal={backupActionSignal}
            onIntervalChange={(intervalHours) => {
              setLocalSettings((prev) => ({
                ...prev,
                backup: { ...(prev.backup ?? DEFAULT_BACKUP_SETTINGS), intervalHours },
              }));
            }}
            onRetainChange={(text) => {
              setBackupRetainText(text);
              if (validateBackupRetainCount(text) === null) {
                const retainCount = Number(text.trim());
                setLocalSettings((prev) => ({
                  ...prev,
                  backup: { ...(prev.backup ?? DEFAULT_BACKUP_SETTINGS), retainCount },
                }));
              }
            }}
          />
        )}
        {tab === 'general' && (
          <GeneralTab
            theme={localSettings.theme || 'system'}
            onThemeChange={(theme) => {
              setLocalSettings((prev) => ({ ...prev, theme }));
              previewThemeOnDocument(theme);
            }}
          />
        )}
        {tab === 'about' && (
          <AboutTab
            version={actions.version}
            updateState={actions.updateState}
            onCheckUpdate={actions.handleCheckUpdate}
            onInstallUpdate={actions.handleInstallUpdate}
            onRelaunch={actions.handleRelaunch}
            onGoToProxy={() => switchTab('proxy')}
          />
        )}
          </div>
        </div>

        {/* 底部居中浮出保存条：相对右侧设置内容区居中，自动适配侧栏展开/收起与 Agent 嵌入 */}
        <div
          role="status"
          data-savebar
          className={cn(
            'absolute bottom-5 left-1/2 z-30 flex max-w-[calc(100%-32px)] -translate-x-1/2 items-center gap-3 rounded-[14px] bg-[var(--sp-ink)] py-2 pl-4 pr-2 text-[var(--sp-bg)] shadow-[var(--sp-shadow-lg)] transition-all duration-200',
            !isDirty && 'pointer-events-none translate-y-5 opacity-0',
          )}
        >
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--sp-warn)]" />
          <div className="min-w-0 truncate text-[13px]" title={`有未保存的更改：${dirtyLabels.join('、')}`}>
            <b className="font-semibold">有未保存的更改</b>{' '}
            <small className="text-xs opacity-75">{dirtyLabels.join('、')}</small>
          </div>
          <button
            type="button"
            disabled={saving || !isDirty}
            onClick={handleDiscard}
            className={cn(SETTINGS_BTN_GHOST, SETTINGS_BTN_SM, 'shrink-0 text-[var(--sp-bg)] hover:bg-white/15 hover:text-[var(--sp-bg)] dark:hover:bg-black/15')}
          >
            放弃
          </button>
          <button type="button" disabled={saving || !isDirty} onClick={() => void handleSave()} className={cn(SETTINGS_BTN_PRIMARY, SETTINGS_BTN_SM, 'shrink-0')}>
            {saving ? <><LoaderCircleIcon size={13} className="animate-spin" />保存中…</> : '保存配置'}
          </button>
        </div>
      </div>

      <ProviderDrawer
        provider={drawerProvider}
        isActive={drawerProvider?.id === localSettings.activeProviderId}
        proxyUrl={activeProxy(localSettings)}
        testing={Boolean(drawerProvider && actions.testingProviderId === drawerProvider.id)}
        testDisabled={actions.testingProviderId !== null}
        testResult={drawerProvider ? actions.providerTestResults[drawerProvider.id] : undefined}
        forceAdvancedOpen={drawerForceAdvanced}
        onClose={() => { setDrawerProviderId(null); setDrawerForceAdvanced(false); }}
        onUpdate={updateProvider}
        onDelete={handleDeleteProvider}
        onSetActive={handleSetActiveProvider}
        onTest={actions.handleTestConnection}
      />

      <Dialog open={Boolean(pendingLeaveTo)} onOpenChange={(open) => !open && clearLeaveRequest()}>
        <DialogContent className={cn('sm:max-w-[480px]', SETTINGS_DIALOG_CONTENT)}>
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-[var(--sp-ink)]">离开前保存更改吗？</DialogTitle>
            <DialogDescription className="text-[13px] text-[var(--sp-ink-3)]">{dirtyLabels.join('、')}有未保存的更改</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2 gap-2">
            <button type="button" className={SETTINGS_BTN} onClick={clearLeaveRequest}>取消</button>
            <button
              type="button"
              className={SETTINGS_BTN}
              onClick={() => {
                clearLeaveRequest();
                handleDiscard();
                onClose?.();
              }}
            >
              不保存，离开
            </button>
            <button
              type="button"
              className={SETTINGS_BTN_PRIMARY}
              onClick={async () => {
                clearLeaveRequest();
                const ok = await handleSave();
                if (ok) onClose?.();
              }}
            >
              保存并离开
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {addProjectsDialog}
    </div>
  );
}
