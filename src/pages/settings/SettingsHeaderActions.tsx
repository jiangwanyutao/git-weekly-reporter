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

export type SettingsTabGroup = '核心配置' | '连接与同步' | '应用与数据';

export interface SettingsTabDef {
  id: SettingsTabId;
  group: SettingsTabGroup;
  label: string;
  subtitle: string;
  icon: typeof FolderIcon;
  agentOnly?: boolean;
}

export const ALL_SETTINGS_TABS: SettingsTabDef[] = [
  { id: 'projects', group: '核心配置', label: 'Git 项目', subtitle: '管理参与统计的本地仓库与默认作者', icon: FolderIcon },
  { id: 'models', group: '核心配置', label: '模型提供商', subtitle: '配置主生成模型、看图兜底与 API 服务商', icon: CpuIcon },
  { id: 'prompts', group: '核心配置', label: '提示词模板', subtitle: '切换或自定义周报生成提示词', icon: MessageSquareTextIcon },
  { id: 'auto', group: '核心配置', label: '自动生成', subtitle: '按周定时在后台生成周报', icon: ClockIcon, agentOnly: true },
  { id: 'notion', group: '连接与同步', label: 'Notion 同步', subtitle: '将周报同步到指定 Notion 页面', icon: SendIcon },
  { id: 'mcp', group: '连接与同步', label: 'MCP 服务', subtitle: '供外部编程工具读写周报与提交记录', icon: ServerIcon },
  { id: 'proxy', group: '连接与同步', label: '网络代理', subtitle: '模型请求、Notion 与更新共用', icon: GlobeIcon },
  { id: 'general', group: '应用与数据', label: '外观主题', subtitle: '选择浅色、深色或跟随系统', icon: PaletteIcon },
  { id: 'backup', group: '应用与数据', label: '数据备份', subtitle: '管理本地配置、周报与对话备份', icon: DatabaseBackupIcon },
  { id: 'about', group: '应用与数据', label: '关于与更新', subtitle: '版本信息与客户端更新', icon: InfoIcon },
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
