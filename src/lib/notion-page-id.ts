// 解析 Notion 页面链接或 32 位 / UUID 格式页面 ID，返回标准带连字符的 32 位小写 UUID
export function parseNotionPageId(raw: string): string {
  const input = raw.trim();
  if (!input) {
    throw new Error('请先填写目标父页面');
  }

  // 去掉锚点，避免把页面里的块 ID 误当成页面 ID
  const withoutHash = input.split('#')[0];

  const uuidMatch = withoutHash.match(
    /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/,
  );
  if (uuidMatch) {
    return uuidMatch[0].toLowerCase();
  }

  // Notion 链接可能带查询参数（如 ?p=<32位ID> 或 ?source=copy_link），先检查查询参数 p，再看路径段
  let candidate = withoutHash;
  if (/^https?:\/\//i.test(withoutHash)) {
    try {
      const url = new URL(withoutHash);
      const peekId = url.searchParams.get('p');
      candidate = peekId && /[0-9a-fA-F]{32}/.test(peekId.replace(/-/g, '')) ? peekId : url.pathname;
    } catch {
      // 非标准 URL 继续按原始字符串尝试提取
    }
  }

  const compactMatches = candidate.match(/[0-9a-fA-F]{32}/g);
  const compact = compactMatches
    ? compactMatches[compactMatches.length - 1].toLowerCase()
    : candidate.replace(/-/g, '').toLowerCase();

  if (!/^[0-9a-f]{32}$/.test(compact)) {
    throw new Error('父页面链接或 ID 无法识别，请粘贴包含 32 位页面 ID 的链接或 ID');
  }

  return compact.replace(
    /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/,
    '$1-$2-$3-$4-$5',
  );
}

// 从 Notion GET /v1/pages/{id} 响应对象中提取页面标题
export function extractNotionPageTitle(page: unknown): string {
  if (!page || typeof page !== 'object') return '未命名页面';
  const properties = (page as Record<string, unknown>).properties;
  if (!properties || typeof properties !== 'object') return '未命名页面';

  for (const prop of Object.values(properties as Record<string, unknown>)) {
    if (!prop || typeof prop !== 'object') continue;
    const record = prop as Record<string, unknown>;
    if (record.type === 'title' && Array.isArray(record.title)) {
      const text = record.title
        .map((item) => (item && typeof item === 'object' ? String((item as Record<string, unknown>).plain_text ?? '') : ''))
        .join('')
        .trim();
      if (text) return text;
    }
  }

  return '未命名页面';
}
