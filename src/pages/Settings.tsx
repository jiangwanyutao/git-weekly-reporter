import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoaderCircleIcon } from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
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

export default function SettingsPage({ embeddedMode }: { embeddedMode?: 'agent' } = {}) {
  const isAgentEmbed = embeddedMode === 'agent';
  const visibleTabs = useMemo(
    () => ALL_SETTINGS_TABS.filter((t) => isAgentEmbed || !t.agentOnly),
    [isAgentEmbed],
  );
  const navigate = useNavigate();
  const { settings, updateSettings, projects, updateProject, removeProject, restoreProject } = useAppStore();
  const { pendingLeaveTo, pendingUpdateCheck, setDirtySections, clearLeaveRequest, consumeUpdateCheck } =
    useSettingsGuardStore();

  const [tab, setTab] = useState<SettingsTabId>('projects');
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

  const currentTabDef = visibleTabs.find((t) => t.id === tab) ?? visibleTabs[0];
  const drawerProvider = localSettings.providers.find((p) => p.id === drawerProviderId) ?? null;

  return (
    <div
      data-settings-page
      className="relative flex h-full min-w-0 overflow-hidden bg-[var(--sp-bg)] text-[var(--sp-ink)]"
    >
      {/* 左侧竖排分区导航：经典 7 项与 Agent 9 项全尺寸一次性可见，零横向滚动 */}
      <nav
        role="tablist"
        aria-orientation="vertical"
        aria-label="系统配置分区"
        className={cn(
          'flex shrink-0 flex-col gap-0.5 overflow-y-auto overflow-x-hidden border-r border-[var(--sp-line)] bg-[var(--sp-surface-2)]',
          isAgentEmbed
            ? 'w-[184px] p-3 max-[1119px]:w-[172px] max-[1119px]:p-2.5'
            : 'w-[196px] px-2.5 py-4 max-[1119px]:w-[176px] max-[1119px]:px-2 max-[1119px]:py-3',
        )}
      >
        {visibleTabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          const meta = tabMeta(item.id);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              data-settings-tab={item.id}
              aria-selected={active}
              title={`${item.label} · ${meta}`}
              onClick={() => switchTab(item.id)}
              className={cn(
                'relative flex h-9 w-full shrink-0 items-center gap-2 whitespace-nowrap rounded-[9px] px-2.5 text-left text-[13px] font-medium transition-colors max-[1119px]:gap-1.5 max-[1119px]:px-2 max-[1119px]:text-[12.5px]',
                active
                  ? 'bg-[var(--sp-primary-soft)] font-semibold text-[var(--sp-primary-ink)]'
                  : 'text-[var(--sp-ink-2)] hover:bg-[var(--sp-surface)] hover:text-[var(--sp-ink)]',
              )}
            >
              <Icon size={15} className="shrink-0" />
              <span className="min-w-0 truncate">{item.label}</span>
              <span
                data-tab-meta
                className={cn(
                  'ml-auto max-w-[68px] shrink-0 truncate text-[11px] font-medium tabular-nums',
                  active ? 'text-[var(--sp-primary-ink)]' : 'text-[var(--sp-ink-3)]',
                )}
              >
                {meta}
              </span>
              {dirtyMap[item.id] && (
                <span data-tab-dirty title="有未保存的更改" className="h-[7px] w-[7px] shrink-0 rounded-full bg-[var(--sp-warn)]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* 右侧内容区（含页头、可滚动正文与相对居中的悬浮保存条） */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header
          className={cn(
            'flex shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-[var(--sp-line)] bg-[var(--sp-bg)]',
            isAgentEmbed
              ? 'px-6 pb-3.5 pt-[18px] max-[1119px]:px-5 max-[1119px]:py-3.5'
              : 'px-8 pb-3.5 pt-[22px] max-[1119px]:px-5 max-[1119px]:py-3.5',
          )}
        >
          <div className="min-w-[220px] flex-1">
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--sp-ink)]">系统配置</h1>
            <p className="mt-0.5 text-[12.5px] text-[var(--sp-ink-3)]">{currentTabDef.subtitle}</p>
          </div>
          <div data-head-actions className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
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

        <div
          ref={scrollRef}
          className={cn(
            'sp-content-scroll min-h-0 flex-1 overflow-auto pb-[100px]',
            isAgentEmbed ? 'px-6 pt-4 max-[1119px]:px-5' : 'px-8 pt-5 max-[1119px]:px-5 max-[1119px]:pt-4',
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
        {isAgentEmbed && tab === 'auto' && (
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
        {isAgentEmbed && tab === 'general' && (
          <GeneralTab
            defaultMode={localSettings.defaultMode ?? 'classic'}
            theme={localSettings.theme || 'system'}
            onDefaultModeChange={(defaultMode) => setLocalSettings((prev) => ({ ...prev, defaultMode }))}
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
                const target = pendingLeaveTo;
                clearLeaveRequest();
                handleDiscard();
                if (target) navigate(target);
              }}
            >
              不保存，离开
            </button>
            <button
              type="button"
              className={SETTINGS_BTN_PRIMARY}
              onClick={async () => {
                const target = pendingLeaveTo;
                clearLeaveRequest();
                const ok = await handleSave();
                if (ok && target) navigate(target);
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
