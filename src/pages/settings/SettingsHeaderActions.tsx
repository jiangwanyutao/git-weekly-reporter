import {
  ClockIcon,
  CopyIcon,
  CpuIcon,
  DatabaseBackupIcon,
  DownloadIcon,
  FolderIcon,
  GlobeIcon,
  InfoIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
  PaletteIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  ServerIcon,
  UploadIcon,
} from '@animateicons/react/lucide';
import { SETTINGS_BTN, SETTINGS_BTN_PRIMARY, type SettingsTabId } from './shared';

export interface SettingsTabDef {
  id: SettingsTabId;
  label: string;
  subtitle: string;
  icon: typeof FolderIcon;
  agentOnly?: boolean;
}

export const ALL_SETTINGS_TABS: SettingsTabDef[] = [
  { id: 'projects', label: 'Git 项目', subtitle: '项目的启用、停用和编辑立即生效；统计作者保存后生效', icon: FolderIcon },
  { id: 'models', label: '模型提供商', subtitle: '生成周报使用「在用」的提供商；测试连接使用当前填写的配置，不需要先保存', icon: CpuIcon },
  { id: 'prompts', label: '提示词模板', subtitle: '左边选模板，右边查看和编辑内容', icon: MessageSquareTextIcon },
  { id: 'auto', label: '自动生成', subtitle: '到点后在后台生成周报，结果出现在对话列表「今天」分组', icon: ClockIcon, agentOnly: true },
  { id: 'notion', label: 'Notion 同步', subtitle: '生成的周报可以同步到 Notion 页面', icon: SendIcon },
  { id: 'proxy', label: '网络代理', subtitle: '桌面端的模型请求、Notion 同步和检查更新共用这个代理', icon: GlobeIcon },
  { id: 'mcp', label: 'MCP 服务', subtitle: '让 Claude Code、Codex 等编程工具通过 MCP 读取提交记录和提示词，写好的周报存回历史周报', icon: ServerIcon },
  { id: 'backup', label: '数据备份', subtitle: '定时或手动备份本地配置、周报与对话记录，支持一键恢复、导出和导入', icon: DatabaseBackupIcon },
  { id: 'general', label: '外观与模式', subtitle: '两种界面共用同一份数据，随时切换', icon: PaletteIcon, agentOnly: true },
  { id: 'about', label: '关于与更新', subtitle: '版本信息和应用更新', icon: InfoIcon },
];

export function SettingsHeaderActions({
  tab,
  scanning,
  notionRunning,
  proxyEnabled,
  proxyRunning,
  mcpCopyDisabled,
  backupBusy,
  updateState,
  onAddProjects,
  onOpenImport,
  onOpenPreset,
  onNewTemplate,
  onVerifyNotion,
  onTestProxy,
  onCopyMcp,
  onBackupNow,
  onImportBackup,
  onCheckUpdate,
}: {
  tab: SettingsTabId;
  scanning: boolean;
  notionRunning: boolean;
  proxyEnabled: boolean;
  proxyRunning: boolean;
  mcpCopyDisabled: boolean;
  backupBusy: boolean;
  updateState: string;
  onAddProjects: () => void;
  onOpenImport: () => void;
  onOpenPreset: () => void;
  onNewTemplate: () => void;
  onVerifyNotion: () => void;
  onTestProxy: () => void;
  onCopyMcp: () => void;
  onBackupNow: () => void;
  onImportBackup: () => void;
  onCheckUpdate: () => void;
}) {
  if (tab === 'projects') {
    return (
      <button type="button" disabled={scanning} onClick={onAddProjects} className={SETTINGS_BTN_PRIMARY}>
        {scanning ? <LoaderCircleIcon size={15} className="animate-spin" /> : <PlusIcon size={15} />}
        {scanning ? '扫描中…' : '添加项目'}
      </button>
    );
  }
  if (tab === 'models') {
    return (
      <>
        <button type="button" onClick={onOpenImport} className={SETTINGS_BTN}>
          <DownloadIcon size={15} />导入 JSON
        </button>
        <button type="button" onClick={onOpenPreset} className={SETTINGS_BTN_PRIMARY}>
          <PlusIcon size={15} />添加提供商
        </button>
      </>
    );
  }
  if (tab === 'prompts') {
    return (
      <button type="button" onClick={onNewTemplate} className={SETTINGS_BTN_PRIMARY}>
        <PlusIcon size={15} />新建模板
      </button>
    );
  }
  if (tab === 'auto' || tab === 'general') {
    return null;
  }
  if (tab === 'notion') {
    return (
      <button type="button" disabled={notionRunning} onClick={onVerifyNotion} className={SETTINGS_BTN}>
        <PlugIcon size={15} />验证连接
      </button>
    );
  }
  if (tab === 'proxy') {
    return (
      <button type="button" disabled={!proxyEnabled || proxyRunning} onClick={onTestProxy} className={SETTINGS_BTN}>
        <PlugIcon size={15} />测试代理
      </button>
    );
  }
  if (tab === 'mcp') {
    return (
      <button type="button" disabled={mcpCopyDisabled} onClick={onCopyMcp} className={SETTINGS_BTN}>
        <CopyIcon size={15} />复制接入配置
      </button>
    );
  }
  if (tab === 'backup') {
    return (
      <>
        <button type="button" disabled={backupBusy} onClick={onImportBackup} className={SETTINGS_BTN}>
          <UploadIcon size={15} />导入备份
        </button>
        <button type="button" disabled={backupBusy} onClick={onBackupNow} className={SETTINGS_BTN_PRIMARY}>
          {backupBusy ? <LoaderCircleIcon size={15} className="animate-spin" /> : <DatabaseBackupIcon size={15} />}
          立即备份
        </button>
      </>
    );
  }
  return (
    <button
      type="button"
      disabled={updateState === 'checking' || updateState === 'downloading'}
      onClick={onCheckUpdate}
      className={SETTINGS_BTN_PRIMARY}
    >
      {updateState === 'checking' ? <LoaderCircleIcon size={15} className="animate-spin" /> : <RefreshCwIcon size={15} />}
      检查更新
    </button>
  );
}
