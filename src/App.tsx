import { Component, type ErrorInfo, type ReactNode, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, useNavigate } from 'react-router-dom';
import { AppSidebar } from '@/components/app-sidebar';
import { Toaster } from '@yusufceng1z/ding-react';
import Dashboard from '@/pages/Dashboard';
import SettingsPage from '@/pages/Settings';
import HistoryPage from '@/pages/History';
import { AgentShell } from '@/pages/agent/AgentShell';
import { TitleBar } from '@/components/TitleBar';
import { useApplyTheme, useTheme } from '@/hooks/use-theme';
import { applyMcpSettings, setupMcpBridge } from '@/lib/mcp-bridge';
import { runAutoBackupCheck } from '@/lib/backup-service';
import { useAppStore } from '@/store';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './index.css';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
// 防止开发模式下 StrictMode 双次挂载重复触发启动 MCP 与启动自动备份
let mcpStartupSynced = false;
let backupStartupChecked = false;
const AUTO_BACKUP_POLL_MS = 60 * 60 * 1000;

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
  const navigate = useNavigate();

  useEffect(() => {
    if (!isTauri) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void setupMcpBridge({
      onViewReport: (reportId) => {
        navigate(`/history?report=${encodeURIComponent(reportId)}`);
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
  }, [navigate]);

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
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="text-sm font-semibold">界面刚遇到一次渲染异常，已自动拦截以保护数据</div>
          <div className="max-w-md break-words text-xs text-muted-foreground">
            {this.state.error.message || '未知错误'}
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted"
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
  const { theme } = useTheme();
  const uiMode = useAppStore((s) => s.uiMode);
  useEffect(() => {
    if (!isTauri) return;
    void getCurrentWindow().show();
  }, []);

  return (
    <div
      data-ui-mode={uiMode}
      className="h-screen w-screen flex flex-col overflow-hidden bg-background text-foreground antialiased"
    >
      <TitleBar />
      <AppErrorBoundary>
        <Router>
          <McpBridgeHost />
          <BackupSchedulerHost />
          {uiMode === 'agent' ? (
            <AgentShell />
          ) : (
            <div className="flex flex-1 min-h-0">
              <AppSidebar />
              <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
                <Routes>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/history" element={<HistoryPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Routes>
              </main>
            </div>
          )}
          <Toaster position="top-center" theme={theme} />
        </Router>
      </AppErrorBoundary>
    </div>
  );
}

export default App;
