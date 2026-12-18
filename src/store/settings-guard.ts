import { create } from 'zustand';

interface SettingsGuardState {
  // 设置页当前有未保存改动的分区名称列表（不持久化）
  dirtySections: string[];
  // 侧栏尝试离开设置页时的目标路径
  pendingLeaveTo: string | null;
  // 侧栏「检查更新」快捷入口的待处理标记
  pendingUpdateCheck: boolean;
  setDirtySections: (sections: string[]) => void;
  requestLeave: (targetPath: string) => void;
  clearLeaveRequest: () => void;
  requestUpdateCheck: () => void;
  consumeUpdateCheck: () => void;
}

export const useSettingsGuardStore = create<SettingsGuardState>((set) => ({
  dirtySections: [],
  pendingLeaveTo: null,
  pendingUpdateCheck: false,
  setDirtySections: (dirtySections) => set({ dirtySections }),
  requestLeave: (pendingLeaveTo) => set({ pendingLeaveTo }),
  clearLeaveRequest: () => set({ pendingLeaveTo: null }),
  requestUpdateCheck: () => set({ pendingUpdateCheck: true }),
  consumeUpdateCheck: () => set({ pendingUpdateCheck: false }),
}));
