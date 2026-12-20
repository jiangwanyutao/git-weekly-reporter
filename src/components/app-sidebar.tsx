import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  HouseIcon,
  HistoryIcon,
  SettingsIcon,
  PlusIcon,
  RefreshCwIcon,
  SunIcon,
  MoonIcon,
  MonitorIcon,
} from '@animateicons/react/lucide';
import { useAppStore } from '@/store';
import { useSettingsGuardStore } from '@/store/settings-guard';
import { getActiveProvider } from '@/lib/glm';
import { getReportKind } from '@/lib/period-summary';
import { useTheme, type Theme } from '@/hooks/use-theme';
import { useAddProjects } from '@/components/AddProjectsDialog';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const ROUTES = [
  { label: '仪表盘', icon: HouseIcon, href: '/' },
  { label: '历史周报', icon: HistoryIcon, href: '/history' },
  { label: '系统配置', icon: SettingsIcon, href: '/settings' },
];

const THEME_OPTIONS: { value: Theme; label: string; icon: typeof SunIcon }[] = [
  { value: 'light', label: '浅色', icon: SunIcon },
  { value: 'dark', label: '深色', icon: MoonIcon },
  { value: 'system', label: '跟随系统', icon: MonitorIcon },
];

const navItem =
  'relative flex h-9 items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-[1119px]:h-10 max-[1119px]:w-10 max-[1119px]:justify-center max-[1119px]:px-0';
const navActive =
  'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground before:absolute before:-left-3 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r before:bg-primary max-[1119px]:before:-left-3';

export function AppSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { settings, reports } = useAppStore();
  const weeklyReportCount = useMemo(
    () => reports.filter((r) => getReportKind(r) === 'weekly').length,
    [reports],
  );
  const { dirtySections, requestLeave, requestUpdateCheck } = useSettingsGuardStore();
  const { theme, setTheme } = useTheme();
  const provider = getActiveProvider(settings);
  const ThemeIcon = THEME_OPTIONS.find((o) => o.value === theme)?.icon ?? MonitorIcon;

  const { addProjects, scanning, addProjectsDialog } = useAddProjects();

  const handleNavigate = (href: string) => {
    if (location.pathname === href) return;
    if (location.pathname === '/settings' && dirtySections.length > 0) {
      requestLeave(href);
      return;
    }
    navigate(href);
  };

  // 快捷操作「检查更新」跳转到设置页的「关于与更新」分区并开始检查
  const handleCheckUpdate = () => {
    requestUpdateCheck();
    if (location.pathname !== '/settings') {
      navigate('/settings');
    }
  };

  const profileTooltip = `${settings.authorName || '未设置作者'} · ${
    provider ? `${provider.name} · ${provider.model}` : '未配置模型'
  } · v${__APP_VERSION__}`;

  return (
    <aside
      data-classic-sidebar
      className="flex w-[232px] shrink-0 flex-col border-r border-border bg-card px-3 py-3.5 transition-[width] duration-150 max-[1119px]:w-16 max-[1119px]:items-center max-[1119px]:px-2 max-[1119px]:py-3"
    >
      <div
        className="flex items-center gap-2.5 px-2 pb-4 max-[1119px]:justify-center max-[1119px]:px-0 max-[1119px]:pb-3.5"
        title="AI周报 · Git Weekly Reporter"
      >
        <img src="/logo.png" alt="AI周报" className="h-[30px] w-[30px] shrink-0 rounded-lg shadow-sm" draggable={false} />
        <div className="leading-tight max-[1119px]:hidden">
          <div className="text-sm font-semibold">AI周报</div>
          <div className="text-[11px] text-muted-foreground">Git Weekly Reporter</div>
        </div>
      </div>

      <div className="px-2.5 pb-1.5 pt-2 text-[11px] font-medium text-muted-foreground max-[1119px]:hidden">工作台</div>
      <nav className="flex flex-col gap-0.5 max-[1119px]:w-full max-[1119px]:items-center max-[1119px]:gap-1">
        {ROUTES.map((r) => {
          const itemTitle =
            r.href === '/history' && weeklyReportCount > 0
              ? `${r.label}（${weeklyReportCount}）`
              : r.label;
          return (
            <button
              key={r.href}
              type="button"
              title={itemTitle}
              aria-label={itemTitle}
              onClick={() => handleNavigate(r.href)}
              className={cn(navItem, 'w-full text-left', location.pathname === r.href && navActive)}
            >
              <r.icon size={17} />
              <span className="max-[1119px]:hidden">{r.label}</span>
              {r.href === '/history' && weeklyReportCount > 0 && (
                <span className="ml-auto rounded-full bg-muted px-1.5 text-[11px] font-medium text-muted-foreground max-[1119px]:absolute max-[1119px]:right-0.5 max-[1119px]:top-0.5 max-[1119px]:ml-0 max-[1119px]:px-1 max-[1119px]:text-[10px] max-[1119px]:leading-[14px]">
                  {weeklyReportCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-2.5 pb-1.5 pt-4 text-[11px] font-medium text-muted-foreground max-[1119px]:hidden">快捷操作</div>
      <nav className="flex flex-col gap-0.5 max-[1119px]:mt-2 max-[1119px]:w-full max-[1119px]:items-center max-[1119px]:gap-1 max-[1119px]:border-t max-[1119px]:border-border max-[1119px]:pt-2">
        <button
          type="button"
          title="添加项目"
          aria-label="添加项目"
          onClick={addProjects}
          disabled={scanning}
          className={cn(navItem, scanning && 'opacity-60')}
        >
          <PlusIcon size={17} />
          <span className="max-[1119px]:hidden">添加项目</span>
        </button>
        <button
          type="button"
          title="检查更新"
          aria-label="检查更新"
          onClick={handleCheckUpdate}
          className={navItem}
        >
          <RefreshCwIcon size={17} />
          <span className="max-[1119px]:hidden">检查更新</span>
        </button>
      </nav>

      <div className="mt-auto flex items-center gap-2.5 border-t border-border pl-1 pt-3 max-[1119px]:w-full max-[1119px]:flex-col max-[1119px]:gap-2 max-[1119px]:pl-0">
        <div
          title={profileTooltip}
          className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground"
        >
          {(settings.authorName || '我').slice(0, 1)}
        </div>
        <div className="min-w-0 leading-tight max-[1119px]:hidden" title={profileTooltip}>
          <div className="truncate text-[13px] font-semibold">{settings.authorName || '未设置作者'}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {provider ? `${provider.name} · ${provider.model}` : '未配置模型'} · v{__APP_VERSION__}
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ml-auto grid h-[30px] w-[30px] shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-[1119px]:ml-0"
              title="切换主题"
              aria-label="切换主题"
            >
              <ThemeIcon size={17} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[130px]">
            {THEME_OPTIONS.map((o) => (
              <DropdownMenuItem key={o.value} onClick={() => setTheme(o.value)} className="cursor-pointer gap-2">
                <o.icon size={15} />
                {o.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {addProjectsDialog}
    </aside>
  );
}
