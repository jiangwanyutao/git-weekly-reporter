// 单调递增的并发请求令牌：只允许最后一次未失效的异步请求提交结果，
// 防止 React.StrictMode 开发态双次挂载或连续切换条件时旧请求覆盖新结果。
export interface LatestRequestGate {
  next: () => number;
  invalidate: () => void;
  isCurrent: (seq: number) => boolean;
}

export function createLatestRequestGate(): LatestRequestGate {
  let seq = 0;
  return {
    next: () => {
      seq += 1;
      return seq;
    },
    invalidate: () => {
      seq += 1;
    },
    isCurrent: (id: number) => id === seq,
  };
}
