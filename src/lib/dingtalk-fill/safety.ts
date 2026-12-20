// 绝对禁止点击的按钮关键词名单（双层防线：TS 编排层 + Rust 原生命令层同时拦截，严禁自动提交）
export const FORBIDDEN_CLICK_KEYWORDS = [
  '提交',
  '发送',
  '立即提交',
  '确认提交',
  '直接提交',
  '提交日志',
  '发送日志',
  'submit',
  'send',
] as const;

export function findForbiddenClickKeyword(label: string): string | null {
  const normalized = label.trim().toLowerCase();
  if (!normalized) return null;
  for (const kw of FORBIDDEN_CLICK_KEYWORDS) {
    if (normalized.includes(kw)) {
      return kw;
    }
  }
  return null;
}

export function assertClickTargetAllowed(label: string): void {
  const hit = findForbiddenClickKeyword(label);
  if (hit) {
    throw new Error(
      `forbidden_action: 禁止点击包含「${hit}」的目标（${label}），自动填写严禁提交，请人工核对后手动提交`,
    );
  }
}
