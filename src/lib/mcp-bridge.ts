import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { toast } from '@/components/ui/toaster';
import { fetchGitLogs, getProjectContext } from '@/lib/git';
import { generateMcpToken, type McpStatus } from '@/lib/mcp';
import { executeMcpTool } from '@/lib/mcp-tools';
import { useAppStore } from '@/store';
import { useMcpRuntimeStore } from '@/store/mcp-runtime';
import type { McpSettings, Report } from '@/types';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

interface McpToolCallPayload {
  id: string;
  name: string;
  args: unknown;
  client?: string;
}

export async function startMcpServer(
  config: McpSettings,
  options?: { retryOnAddrInUse?: boolean },
): Promise<string> {
  return invoke<string>('mcp_start', {
    host: config.host,
    port: config.port,
    token: config.token,
    retryOnAddrInUse: options?.retryOnAddrInUse ?? false,
  });
}

export async function stopMcpServer(): Promise<void> {
  return invoke<void>('mcp_stop');
}

export async function fetchMcpStatus(): Promise<McpStatus> {
  return invoke<McpStatus>('mcp_status');
}

export async function fetchMcpLanIp(): Promise<string> {
  return invoke<string>('mcp_lan_ip');
}

// 刷新运行状态并同步到运行时 store
export async function refreshMcpStatus(): Promise<McpStatus | null> {
  if (!isTauri) return null;
  const status = await fetchMcpStatus();
  useMcpRuntimeStore.getState().setStatus(status);
  return status;
}

// 按指定 MCP 配置启动或停止服务，失败时记录错误并用 Ding 提示原文
export async function applyMcpSettings(
  mcp: McpSettings,
  options?: { retryOnAddrInUse?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  if (!isTauri) return { ok: true };
  const runtime = useMcpRuntimeStore.getState();

  if (!mcp.enabled) {
    try {
      await stopMcpServer();
      runtime.setStartError(null);
      await refreshMcpStatus();
      return { ok: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      runtime.setStartError(msg);
      toast.error('停止 MCP 服务失败', { description: msg });
      return { ok: false, error: msg };
    }
  }

  let effective = mcp;
  if (!effective.token) {
    const token = generateMcpToken();
    effective = { ...mcp, token };
    useAppStore.getState().updateSettings({ mcp: effective });
  }

  try {
    await startMcpServer(effective, options);
    runtime.setStartError(null);
    await refreshMcpStatus();
    return { ok: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    runtime.setStartError(msg);
    await refreshMcpStatus().catch(() => {});
    toast.error('MCP 服务启动失败', { description: msg });
    return { ok: false, error: msg };
  }
}

// 在主窗口挂载 mcp-tool-call 事件监听，将工具调用分发到现有 TS 实现并回传结果
export async function setupMcpBridge(options?: {
  onViewReport?: (reportId: string) => void;
}): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<McpToolCallPayload>('mcp-tool-call', async (event) => {
    const { id, name, args, client } = event.payload;
    try {
      const state = useAppStore.getState();
      const clientName = client?.trim() || 'MCP 客户端';
      let savedReport: Report | null = null;
      const result = await executeMcpTool(
        name,
        args,
        {
          projects: state.projects,
          settings: state.settings,
          reports: state.reports,
        },
        {
          fetchGitLogs,
          getProjectContext,
          clientName,
          addReport: (report) => {
            useAppStore.getState().addReport(report);
            savedReport = report;
          },
        },
      );
      if (savedReport) {
        const reportRef: Report = savedReport;
        toast.success(`已从 ${clientName} 收到一份周报`, {
          action: {
            label: '查看',
            onClick: () => options?.onViewReport?.(reportRef.id),
          },
        });
      }
      await invoke('mcp_tool_result', { id, ok: true, result, error: null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[mcp-bridge] 工具 ${name} 返回错误:`, message);
      await invoke('mcp_tool_result', { id, ok: false, result: null, error: message }).catch(
        (replyErr) => console.error('[mcp-bridge] 回传错误结果失败:', replyErr),
      );
    }
  });
}
