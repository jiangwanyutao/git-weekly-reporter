import { invoke } from '@tauri-apps/api/core';
import { validateProxyUrl } from '@/lib/proxy';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface ProxyTestResult {
  status: number;
  latencyMs: number;
}

// 通过填写的代理地址请求 https://api.github.com，返回 HTTP 状态码和耗时（毫秒）
export async function testProxyConnection(proxyUrl: string): Promise<ProxyTestResult> {
  const formatError = validateProxyUrl(proxyUrl);
  if (formatError) {
    throw new Error(formatError);
  }

  if (!isTauri) {
    throw new Error('Web 模式无法测试本地代理，请在桌面客户端中使用');
  }

  try {
    const result = await invoke<{ status: number; latency_ms: number }>('test_proxy', {
      proxyUrl: proxyUrl.trim(),
    });
    return { status: result.status, latencyMs: result.latency_ms };
  } catch (error) {
    console.error('代理连接测试失败:', error);
    const message = error instanceof Error ? error.message : String(error || '代理测试失败');
    throw new Error(message);
  }
}
