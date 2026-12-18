import { create } from 'zustand';
import type { McpStatus } from '@/lib/mcp';

interface McpRuntimeState {
  status: McpStatus | null;
  startError: string | null;
  lanIp: string | null;
  setStatus: (status: McpStatus | null) => void;
  setStartError: (error: string | null) => void;
  setLanIp: (ip: string | null) => void;
}

export const useMcpRuntimeStore = create<McpRuntimeState>((set) => ({
  status: null,
  startError: null,
  lanIp: null,
  setStatus: (status) => set({ status }),
  setStartError: (startError) => set({ startError }),
  setLanIp: (lanIp) => set({ lanIp }),
}));
