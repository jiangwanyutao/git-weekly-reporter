import { toast } from '@yusufceng1z/ding-react';

/**
 * 通用剪贴板复制工具，统一弹出项目内置的 Ding toast 提示。
 * 返回是否复制成功，便于调用方同步切换图标对勾态。
 */
export async function copyText(text: string, label = '内容'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制${label}`);
    return true;
  } catch {
    toast.error('复制失败', { description: '无法访问剪贴板' });
    return false;
  }
}
