import { useCallback, useState, useRef } from 'react';
import { relaunch } from '@tauri-apps/plugin-process';
import { useAppStore } from '@/store';
import { findUpdate, installUpdate, type FoundUpdate } from '@/lib/updater';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { toast } from '@/components/ui/toaster';
import { DownloadIcon, RefreshCwIcon, CircleCheckIcon, CircleXIcon } from '@animateicons/react/lucide';

type UpdateStatus = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';

interface UpdateState {
  status: UpdateStatus;
  found: FoundUpdate | null;
  progress: number;
  downloadedSize: number;
  totalSize: number;
  error: string | null;
}

export function useUpdateDialog() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<UpdateState>({
    status: 'idle',
    found: null,
    progress: 0,
    downloadedSize: 0,
    totalSize: 0,
    error: null,
  });

  const checkForUpdate = async () => {
    setOpen(true);
    setState(prev => ({ ...prev, status: 'checking', error: null }));

    try {
      const found = await findUpdate(useAppStore.getState().settings);
      if (found) {
        setState(prev => ({ ...prev, status: 'available', found }));
      } else {
        setState(prev => ({ ...prev, status: 'idle' }));
        toast.info('检查更新', { description: '当前已是最新版本' });
        setOpen(false);
      }
    } catch (error: any) {
      console.error(error);
      setState(prev => ({
        ...prev,
        status: 'error',
        error: error?.message || String(error) || '检查更新失败'
      }));
    }
  };

  // Use refs to track progress state without triggering re-renders
  const progressRef = useRef({
    total: 0,
    downloaded: 0,
    lastUpdateTime: 0,
    lastUpdateProgress: 0,
  });

  const startDownload = async () => {
    if (!state.found) return;

    setState(prev => ({ ...prev, status: 'downloading', progress: 0 }));

    // Reset progress ref
    progressRef.current = {
      total: 0,
      downloaded: 0,
      lastUpdateTime: 0,
      lastUpdateProgress: 0,
    };

    try {
      await installUpdate(useAppStore.getState().settings, state.found, (event) => {
        switch (event.event) {
          case 'Started':
            // 换线路重试时会重新开始下载，进度清零
            progressRef.current.total = event.data.contentLength || 0;
            progressRef.current.downloaded = 0;
            progressRef.current.lastUpdateProgress = 0;
            setState(prev => ({
              ...prev,
              totalSize: progressRef.current.total
            }));
            break;
          case 'Progress':
            progressRef.current.downloaded += event.data.chunkLength;

            const { total, downloaded, lastUpdateTime, lastUpdateProgress } = progressRef.current;
            const progress = total > 0 ? Math.round((downloaded / total) * 100) : 0;
            const now = Date.now();

            // Throttle UI updates: update only if progress increased by >=1% OR >100ms passed
            if (progress > lastUpdateProgress || (now - lastUpdateTime) > 100) {
              progressRef.current.lastUpdateTime = now;
              progressRef.current.lastUpdateProgress = progress;

              setState(prev => ({
                ...prev,
                downloadedSize: downloaded,
                progress,
              }));
            }
            break;
          case 'Finished':
            setState(prev => ({ ...prev, status: 'ready', progress: 100 }));
            break;
        }
      });

      setState(prev => ({ ...prev, status: 'ready', progress: 100 }));
    } catch (error: any) {
      console.error(error);
      setState(prev => ({
        ...prev,
        status: 'error',
        error: error?.message || String(error) || '下载更新失败'
      }));
    }
  };

  const handleRelaunch = async () => {
    try {
      await relaunch();
    } catch (error) {
      console.error(error);
      toast.error('重启失败', {
        description: '请手动关闭并重新打开应用',
      });
    }
  };

  const closeDialog = () => {
    if (state.status !== 'downloading') {
      setOpen(false);
      setState({
        status: 'idle',
        found: null,
        progress: 0,
        downloadedSize: 0,
        totalSize: 0,
        error: null,
      });
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  // 必须是元素而不是在钩子里定义的组件：组件函数每次渲染都是新的，React 会把整个弹窗卸载重建，
  // 下载进度一更新，遮罩淡入和缩放动画就重放一次，Windows 上表现为屏幕一直闪
  const updateDialog = (
    <Dialog open={open} onOpenChange={closeDialog}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {state.status === 'checking' && (
              <>
                <RefreshCwIcon size={20} className="animate-spin" />
                检查更新中...
              </>
            )}
            {state.status === 'available' && (
              <>
                <DownloadIcon size={20} />
                发现新版本
              </>
            )}
            {state.status === 'downloading' && (
              <>
                <DownloadIcon size={20} className="animate-pulse" />
                正在下载更新
              </>
            )}
            {state.status === 'ready' && (
              <>
                <CircleCheckIcon size={20} className="text-success" />
                更新已就绪
              </>
            )}
            {state.status === 'error' && (
              <>
                <CircleXIcon size={20} className="text-destructive" />
                更新失败
              </>
            )}
          </DialogTitle>
          <DialogDescription>
            {state.status === 'checking' && '正在检查是否有新版本...'}
            {state.status === 'available' && state.found && (
              <div className="space-y-2 mt-2">
                <p><strong>版本:</strong> {state.found.update.version}</p>
                {state.found.update.body && (
                  <div>
                    <strong>更新内容:</strong>
                    <p className="mt-1 text-sm whitespace-pre-wrap max-h-32 overflow-y-auto">
                      {state.found.update.body}
                    </p>
                  </div>
                )}
              </div>
            )}
            {state.status === 'downloading' && (
              <div className="space-y-3 mt-3">
                <Progress value={state.progress} className="h-2" />
                <div className="flex justify-between text-sm">
                  <span>{state.progress}%</span>
                  <span>
                    {formatBytes(state.downloadedSize)} / {formatBytes(state.totalSize)}
                  </span>
                </div>
              </div>
            )}
            {state.status === 'ready' && '更新已下载完成，点击下方按钮重启应用以完成安装。'}
            {state.status === 'error' && (
              <p className="text-destructive">{state.error}</p>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          {state.status === 'available' && (
            <>
              <Button variant="outline" onClick={closeDialog}>
                稍后再说
              </Button>
              <Button onClick={startDownload}>
                <DownloadIcon size={16} />
                立即更新
              </Button>
            </>
          )}
          {state.status === 'ready' && (
            <Button onClick={handleRelaunch}>
              <RefreshCwIcon size={16} />
              重启应用
            </Button>
          )}
          {state.status === 'error' && (
            <Button variant="outline" onClick={closeDialog}>
              关闭
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const openWithUpdate = useCallback((found: FoundUpdate) => {
    setState({
      status: 'available',
      found,
      progress: 0,
      downloadedSize: 0,
      totalSize: 0,
      error: null,
    });
    setOpen(true);
  }, []);

  return {
    checkForUpdate,
    openWithUpdate,
    updateDialog,
  };
}
