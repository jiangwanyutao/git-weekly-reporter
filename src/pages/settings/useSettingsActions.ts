import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { toast } from '@/components/ui/toaster';
import dayjs from 'dayjs';
import { testModelConnection } from '@/lib/glm';
import { verifyNotionConnection } from '@/lib/notion';
import { activeProxy, validateProxyUrl } from '@/lib/proxy';
import { testProxyConnection } from '@/lib/proxy-test';
import { findUpdate, installUpdate } from '@/lib/updater';
import type { AppSettings } from '@/types';
import {
  type ProviderTestResult,
  type SimpleTestResult,
  type UpdateViewState,
  providerEndpointPreview,
  providerTestKey,
  safeProviderMessage,
} from './shared';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function useSettingsActions(
  localSettings: AppSettings,
  proxyInputRef: RefObject<HTMLInputElement | null>,
  onOpenAboutTab: () => void,
) {
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [providerTestResults, setProviderTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [notionTest, setNotionTest] = useState<SimpleTestResult | null>(null);
  const [proxyTest, setProxyTest] = useState<SimpleTestResult | null>(null);
  const [proxyTouched, setProxyTouched] = useState(false);
  const [version, setVersion] = useState(__APP_VERSION__);
  const [updateState, setUpdateState] = useState<UpdateViewState>({
    state: 'idle',
    found: null,
    progress: 0,
    downloadedSize: 0,
    totalSize: 0,
    error: null,
    checkedAt: null,
  });

  const progressRef = useRef({ total: 0, downloaded: 0, lastTime: 0, lastProgress: 0 });

  useEffect(() => {
    if (isTauri) {
      getVersion().then(setVersion).catch(() => {});
    }
  }, []);

  const handleTestConnection = useCallback(
    async (providerId = localSettings.activeProviderId) => {
      const provider = localSettings.providers.find((item) => item.id === providerId);
      if (!provider) return;
      const proxyUrl = activeProxy(localSettings);
      const configKey = providerTestKey(provider, proxyUrl);
      const endpoint = providerEndpointPreview(provider);
      setProviderTestResults((prev) => {
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
      setTestingProviderId(providerId);
      const startedAt = performance.now();
      try {
        const result = await testModelConnection({ ...localSettings, activeProviderId: providerId });
        const ms = Math.max(1, Math.round(performance.now() - startedAt));
        const message = safeProviderMessage(
          `${result.providerName} ${result.model} 可正常访问`,
          provider,
          proxyUrl,
        );
        setProviderTestResults((prev) => ({
          ...prev,
          [providerId]: { configKey, state: 'ok', ms, message, endpoint },
        }));
        toast.success(`${result.providerName} 连接正常`, {
          description: `${result.model} 回复用时 ${ms} 毫秒`,
        });
      } catch (error) {
        console.error('模型连接测试失败:', error);
        const rawMessage = error instanceof Error ? error.message : String(error);
        const message = safeProviderMessage(rawMessage, provider, proxyUrl);
        setProviderTestResults((prev) => ({
          ...prev,
          [providerId]: { configKey, state: 'bad', message, endpoint },
        }));
        toast.error(`${provider.name || '提供商'} 连接失败`, { description: message });
      } finally {
        setTestingProviderId(null);
      }
    },
    [localSettings],
  );

  const handleVerifyNotion = useCallback(async () => {
    setNotionTest({ state: 'run', title: '正在验证 Token 和页面权限…' });
    try {
      const res = await verifyNotionConnection({
        token: localSettings.notionApiKey,
        parentPage: localSettings.notionParentPageId,
        proxyUrl: activeProxy(localSettings),
      });
      setNotionTest({
        state: 'ok',
        title: `已连接，父页面「${res.title}」可访问`,
        desc: res.id ? `页面 ID ${res.id}` : undefined,
      });
      toast.success('Notion 连接正常', { description: `父页面「${res.title}」` });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNotionTest({ state: 'bad', title: message });
      toast.error('Notion 验证失败', { description: message });
    }
  }, [localSettings]);

  const handleTestProxy = useCallback(async () => {
    setProxyTouched(true);
    const formatError = validateProxyUrl(localSettings.proxyUrl);
    if (formatError) {
      setProxyTest({ state: 'bad', title: '代理地址格式不对', desc: formatError });
      proxyInputRef.current?.focus();
      return;
    }
    setProxyTest({ state: 'run', title: '正在通过代理连接 api.github.com…' });
    try {
      const res = await testProxyConnection(localSettings.proxyUrl);
      setProxyTest({
        state: 'ok',
        title: '代理可用',
        desc: `通过代理访问 api.github.com 用时 ${res.latencyMs}ms（HTTP ${res.status}）`,
      });
      toast.success('代理可用', { description: `访问 api.github.com 用时 ${res.latencyMs}ms` });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setProxyTest({ state: 'bad', title: '代理连接失败', desc: message });
      toast.error('代理连接失败', { description: message });
    }
  }, [localSettings.proxyUrl, proxyInputRef]);

  const handleCheckUpdate = useCallback(async () => {
    onOpenAboutTab();
    if (!isTauri) {
      toast.warning('Web 模式', { description: '请在客户端中检查更新' });
      return;
    }
    setUpdateState((prev) => ({ ...prev, state: 'checking', error: null }));
    try {
      const found = await findUpdate(localSettings);
      const checkedAt = dayjs().format('HH:mm');
      if (found) {
        setUpdateState({
          state: 'available',
          found,
          progress: 0,
          downloadedSize: 0,
          totalSize: 0,
          error: null,
          checkedAt,
        });
        toast.info(`发现新版本 v${found.update.version}`);
      } else {
        setUpdateState({
          state: 'latest',
          found: null,
          progress: 0,
          downloadedSize: 0,
          totalSize: 0,
          error: null,
          checkedAt,
        });
        toast.success('已是最新版本', { description: `v${version || __APP_VERSION__}` });
      }
    } catch (error) {
      console.error('检查更新失败:', error);
      const message = error instanceof Error ? error.message : String(error);
      setUpdateState((prev) => ({
        ...prev,
        state: 'error',
        error: message,
        checkedAt: dayjs().format('HH:mm'),
      }));
      toast.error('检查更新失败', { description: message });
    }
  }, [localSettings, onOpenAboutTab, version]);

  const handleInstallUpdate = useCallback(async () => {
    if (!updateState.found) return;
    setUpdateState((prev) => ({
      ...prev,
      state: 'downloading',
      progress: 0,
      downloadedSize: 0,
      totalSize: 0,
      error: null,
    }));
    progressRef.current = { total: 0, downloaded: 0, lastTime: 0, lastProgress: 0 };
    try {
      await installUpdate(localSettings, updateState.found, (event) => {
        if (event.event === 'Started') {
          progressRef.current.total = event.data.contentLength || 0;
          progressRef.current.downloaded = 0;
          progressRef.current.lastProgress = 0;
          setUpdateState((prev) => ({ ...prev, totalSize: progressRef.current.total }));
        } else if (event.event === 'Progress') {
          progressRef.current.downloaded += event.data.chunkLength;
          const { total, downloaded, lastTime, lastProgress } = progressRef.current;
          const progress = total > 0 ? Math.round((downloaded / total) * 100) : 0;
          const now = Date.now();
          if (progress > lastProgress || now - lastTime > 100) {
            progressRef.current.lastTime = now;
            progressRef.current.lastProgress = progress;
            setUpdateState((prev) => ({ ...prev, downloadedSize: downloaded, progress }));
          }
        } else if (event.event === 'Finished') {
          setUpdateState((prev) => ({ ...prev, state: 'ready', progress: 100 }));
        }
      });
      setUpdateState((prev) => ({ ...prev, state: 'ready', progress: 100 }));
      toast.success('更新下载完成', { description: '重启应用后生效' });
    } catch (error) {
      console.error('下载更新失败:', error);
      const message = error instanceof Error ? error.message : String(error);
      setUpdateState((prev) => ({ ...prev, state: 'error', error: message }));
      toast.error('更新失败', { description: message });
    }
  }, [localSettings, updateState.found]);

  const handleRelaunch = useCallback(async () => {
    try {
      await relaunch();
    } catch (error) {
      console.error('重启应用失败:', error);
      toast.error('重启失败', { description: '请手动关闭并重新打开应用' });
    }
  }, []);

  const resetTransientResults = useCallback(() => {
    setProxyTouched(false);
    setProxyTest(null);
    setNotionTest(null);
  }, []);

  return {
    version,
    testingProviderId,
    providerTestResults,
    notionTest,
    setNotionTest,
    proxyTest,
    setProxyTest,
    proxyTouched,
    setProxyTouched,
    updateState,
    handleTestConnection,
    handleVerifyNotion,
    handleTestProxy,
    handleCheckUpdate,
    handleInstallUpdate,
    handleRelaunch,
    resetTransientResults,
  };
}
