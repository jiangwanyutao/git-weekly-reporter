import { useEffect } from 'react';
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
    </div>
  );
}

export default App;
