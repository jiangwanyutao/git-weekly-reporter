import { Component, type ErrorInfo, type ReactNode, useEffect } from 'react';
import { MotionConfig } from 'motion/react';
import { GlobalTooltipHost } from '@/components/ui/global-tooltip';
import { Toaster, toast } from '@/components/ui/toaster';
import { useUpdateDialog } from '@/components/UpdateDialog';
import { AgentShell } from '@/pages/agent/AgentShell';
import { useApplyTheme } from '@/hooks/use-theme';
import { applyMcpSettings, setupMcpBridge } from '@/lib/mcp-bridge';
import { runAutoBackupCheck } from '@/lib/backup-service';
import { findUpdate } from '@/lib/updater';
import { useAppStore } from '@/store';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './index.css';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
// 防止开发模式下 StrictMode 双次挂载重复触发启动 MCP、自动备份与启动检查更新
let mcpStartupSynced = false;
let backupStartupChecked = false;
let updateStartupChecked = false;
const AUTO_BACKUP_POLL_MS = 60 * 60 * 1000;
const STARTUP_UPDATE_DELAY_MS = 2000;

function StartupUpdateHost() {
  const { openWithUpdate, updateDialog } = useUpdateDialog();

  useEffect(() => {
    if (!isTauri) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const triggerCheck = () => {
      if (updateStartupChecked) return;
      updateStartupChecked = true;
      timer = window.setTimeout(() => {
        void findUpdate(useAppStore.getState().settings)
          .then((found) => {
            if (!found) return;
            toast.info(`发现新版本 v${found.update.version}`, {
              description: '点击查看更新内容并一键安装',
              duration: 10000,
              action: {
                label: '立即更新',
                onClick: () => openWithUpdate(found),
              },
            });
          })
          .catch((error) => {
            console.warn('[updater] 启动静默检查更新失败:', error);
          });
      }, STARTUP_UPDATE_DELAY_MS);
    };

    let unsubHydration: (() => void) | null = null;
    if (useAppStore.persist.hasHydrated()) {
      triggerCheck();
    } else {
      unsubHydration = useAppStore.persist.onFinishHydration(() => {
        triggerCheck();
      });
    }

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      if (unsubHydration) unsubHydration();
    };
  }, [openWithUpdate]);

  return updateDialog;
}

function BackupSchedulerHost() {
  useEffect(() => {
    if (!isTauri) return;

    const triggerStartupCheck = () => {
      if (backupStartupChecked) return;
      backupStartupChecked = true;
      void runAutoBackupCheck({ notifyOnError: true });
    };

    let unsubHydration: (() => void) | null = null;
    if (useAppStore.persist.hasHydrated()) {
      triggerStartupCheck();
    } else {
      unsubHydration = useAppStore.persist.onFinishHydration(() => {
        triggerStartupCheck();
      });
    }

    const timer = window.setInterval(() => {
      void runAutoBackupCheck({ notifyOnError: true });
    }, AUTO_BACKUP_POLL_MS);

    return () => {
      window.clearInterval(timer);
      if (unsubHydration) unsubHydration();
    };
  }, []);

  return null;
}

function McpBridgeHost() {
  useEffect(() => {
    if (!isTauri) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void setupMcpBridge({
      onViewReport: (reportId) => {
        useAppStore.getState().setPendingOpenReportId(reportId);
      },
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch((error) => {
        console.error('[mcp] 注册工具调用监听失败:', error);
      });

    const syncStartupMcp = () => {
      if (mcpStartupSynced) return;
      mcpStartupSynced = true;
      const mcp = useAppStore.getState().settings.mcp;
      if (mcp.enabled) {
        void applyMcpSettings(mcp, { retryOnAddrInUse: true });
      }
    };

    let unsubHydration: (() => void) | null = null;
    if (useAppStore.persist.hasHydrated()) {
      syncStartupMcp();
    } else {
      unsubHydration = useAppStore.persist.onFinishHydration(() => {
        syncStartupMcp();
      });
    }

    return () => {
      disposed = true;
      if (unlisten) unlisten();
      if (unsubHydration) unsubHydration();
    };
  }, []);

  return null;
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AppErrorBoundary] 界面渲染异常:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[var(--ag-sunken)] p-6 text-center text-[var(--ag-ink)]">
          <div className="text-sm font-semibold">界面刚遇到一次渲染异常，已自动拦截以保护数据</div>
          <div className="max-w-md break-words text-xs text-[var(--ag-ink2)]">
            {this.state.error.message || '未知错误'}
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-[8px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--ag-wash)]"
          >
            恢复界面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  useApplyTheme();
  useEffect(() => {
    if (!isTauri) return;
    void getCurrentWindow().show();
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-kettu-app
        className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--ag-sunken)] text-[var(--ag-ink)] antialiased"
      >
        <AppErrorBoundary>
          <McpBridgeHost />
          <BackupSchedulerHost />
          <StartupUpdateHost />
          <AgentShell />
          <Toaster />
          <GlobalTooltipHost />
        </AppErrorBoundary>
      </div>
    </MotionConfig>
  );
}

export default App;
