import type { ModelProvider, ProviderProtocol } from '@/types';
import { resolveProviderAddress } from './provider-config.ts';

export function buildEndpoint(provider: ModelProvider, stream = false): string {
  const { baseUrl: address, endpointMode: mode } = resolveProviderAddress(provider);
  if (mode === 'full' && provider.protocol !== 'gemini') return address;
  const url = new URL(address);
  if (mode === 'base') {
    const path = provider.protocol === 'responses' ? '/responses'
      : provider.protocol === 'anthropic' ? '/messages'
        : provider.protocol === 'gemini'
          ? `/models/${encodeURIComponent(provider.model.replace(/^models\//, ''))}:generateContent`
          : '/chat/completions';
    const existing = url.pathname.replace(/\/+$/, '');
    url.pathname = existing.endsWith(path) ? existing : existing + path;
  }
  if (provider.protocol === 'gemini') {
    url.pathname = url.pathname.replace(/:(streamGenerateContent|generateContent)$/, stream ? ':streamGenerateContent' : ':generateContent');
    if (stream) url.searchParams.set('alt', 'sse');
    else if (url.searchParams.get('alt') === 'sse') url.searchParams.delete('alt');
  }
  return url.toString();
}

// 解析 base64 data URL（如 data:image/jpeg;base64,...），格式非法直接报错
export function parseImageDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error('图片格式无效，必须提供 base64 编码的 data:image/... URL');
  }
  return { mimeType: match[1], data: match[2].replace(/\s+/g, '') };
}

export function buildRequestBody(
  protocol: ProviderProtocol, model: string, prompt: string, stream: boolean,
  maxTokens = stream ? 32768 : 64, disableThinking = false, images?: string[],
): Record<string, unknown> {
  const temperature = stream ? 0.3 : 1.0;
  const imageList = images?.filter((item) => item.trim().length > 0) ?? [];
  const hasImages = imageList.length > 0;

  if (protocol === 'gemini') {
    const parts: Record<string, unknown>[] = hasImages
      ? [
          ...imageList.map((url) => {
            const { mimeType, data } = parseImageDataUrl(url);
            return { inline_data: { mime_type: mimeType, data } };
          }),
          { text: prompt },
        ]
      : [{ text: prompt }];
    return {
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature, maxOutputTokens: maxTokens },
    };
  }
  if (protocol === 'responses') {
    const content: unknown = hasImages
      ? [
          { type: 'input_text', text: prompt },
          ...imageList.map((url) => {
            parseImageDataUrl(url);
            return { type: 'input_image', image_url: url.trim() };
          }),
        ]
      : prompt;
    return {
      model, input: [{ role: 'user', content }], stream,
      temperature, max_output_tokens: maxTokens,
    };
  }
  const messageContent: unknown = !hasImages
    ? prompt
    : protocol === 'anthropic'
      ? [
          ...imageList.map((url) => {
            const { mimeType, data } = parseImageDataUrl(url);
            return {
              type: 'image',
              source: { type: 'base64', media_type: mimeType, data },
            };
          }),
          { type: 'text', text: prompt },
        ]
      : [
          { type: 'text', text: prompt },
          ...imageList.map((url) => {
            parseImageDataUrl(url);
            return { type: 'image_url', image_url: { url: url.trim() } };
          }),
        ];
  const body: Record<string, unknown> = {
    model, messages: [{ role: 'user', content: messageContent }], stream,
    temperature, max_tokens: maxTokens,
  };
  if (protocol === 'glm') body.thinking = { type: 'enabled' };
  if (protocol === 'minimax') body.reasoning_split = true;
  // 智谱、火山方舟、DeepSeek 都认这个字段；MiniMax M2 系列会忽略它，M3 起生效
  if (disableThinking && protocol !== 'anthropic') body.thinking = { type: 'disabled' };
  return body;
}

function throwApiError(data: any) {
  const error = data?.error ?? data?.response?.error;
  if (error || data?.type === 'error' || data?.type === 'response.failed') {
    throw new Error(typeof error === 'string' ? error : error?.message || data?.message || '模型服务返回错误');
  }
}

function checkFinish(reason: string | undefined, text: string) {
  if (['length', 'max_tokens', 'MAX_TOKENS', 'max_output_tokens'].includes(reason ?? '')) {
    throw Object.assign(new Error('模型输出达到长度上限被截断，请减少提交数量或提高输出上限'), { partialContent: text });
  }
  if (reason && !['stop', 'end_turn', 'stop_sequence', 'STOP', 'completed'].includes(reason)) {
    throw new Error(`模型未正常完成响应 (${reason})`);
  }
}

export function readResponseText(protocol: ProviderProtocol, data: any): string {
  throwApiError(data);
  let text: string | undefined;
  let finish: string | undefined;
  if (protocol === 'anthropic') {
    text = data?.content?.filter((part: any) => part.type === 'text').map((part: any) => part.text).join('');
    finish = data?.stop_reason;
  } else if (protocol === 'responses') {
    text = data?.output_text ?? data?.output?.filter((item: any) => item.type === 'message')
      .flatMap((item: any) => item.content ?? []).filter((part: any) => part.type === 'output_text')
      .map((part: any) => part.text).join('');
    finish = data?.status === 'incomplete' ? data?.incomplete_details?.reason ?? 'incomplete' : data?.status;
  } else if (protocol === 'gemini') {
    if (data?.promptFeedback?.blockReason) throw new Error(`模型拒绝了请求 (${data.promptFeedback.blockReason})`);
    text = data?.candidates?.[0]?.content?.parts?.filter((part: any) => !part.thought)
      .map((part: any) => part.text ?? '').join('');
    finish = data?.candidates?.[0]?.finishReason;
  } else {
    text = data?.choices?.[0]?.message?.content;
    finish = data?.choices?.[0]?.finish_reason;
  }
  checkFinish(finish, typeof text === 'string' ? text : '');
  if (typeof text !== 'string' || !text.trim()) throw new Error('模型没有返回正文，请检查接口协议和模型配置');
  return text;
}

export interface ModelDelta {
  content: string;
  reasoning: string;
  finishReason?: string;
  done?: boolean;
}

export function parseStreamEvent(protocol: ProviderProtocol, raw: string, reasoning: string): ModelDelta {
  if (raw.trim() === '[DONE]') return { content: '', reasoning, done: true };
  let data: any;
  try { data = JSON.parse(raw); }
  catch { throw new Error('模型流响应不是有效 JSON，请检查接口协议'); }
  throwApiError(data);
  const result: ModelDelta = { content: '', reasoning };
  if (protocol === 'anthropic') {
    if (data.type === 'content_block_start') {
      result.content = data.content_block?.type === 'text' ? data.content_block.text ?? '' : '';
      result.reasoning += data.content_block?.type === 'thinking' ? data.content_block.thinking ?? '' : '';
    }
    if (data.type === 'content_block_delta') {
      result.content = data.delta?.type === 'text_delta' ? data.delta.text ?? '' : '';
      result.reasoning += data.delta?.type === 'thinking_delta' ? data.delta.thinking ?? '' : '';
    }
    if (data.type === 'message_delta') result.finishReason = data.delta?.stop_reason;
    if (data.type === 'message_stop') result.done = true;
  } else if (protocol === 'responses') {
    if (data.type === 'response.output_text.delta') result.content = data.delta ?? '';
    if (['response.reasoning_summary_text.delta', 'response.reasoning_text.delta'].includes(data.type)) result.reasoning += data.delta ?? '';
    if (data.type === 'response.completed') { result.done = true; result.finishReason = 'completed'; }
    if (data.type === 'response.incomplete') {
      result.done = true;
      result.finishReason = data.response?.incomplete_details?.reason ?? 'incomplete';
    }
  } else if (protocol === 'gemini') {
    if (data?.promptFeedback?.blockReason) throw new Error(`模型拒绝了请求 (${data.promptFeedback.blockReason})`);
    for (const part of data.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought) result.reasoning += part.text ?? '';
      else result.content += part.text ?? '';
    }
    result.finishReason = data.candidates?.[0]?.finishReason;
  } else {
    const choice = data.choices?.[0];
    const delta = choice?.delta;
    result.content = delta?.content ?? '';
    result.finishReason = choice?.finish_reason;
    if (delta?.reasoning_content) result.reasoning += delta.reasoning_content;
    else for (const part of delta?.reasoning_details ?? []) {
      if (typeof part.text === 'string') result.reasoning = part.text.startsWith(result.reasoning) ? part.text : result.reasoning + part.text;
    }
  }
  return result;
}

export { checkFinish };

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  rawArguments: string;
}

export type AgentChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string; images?: string[] }
  | { role: 'assistant'; content: string; toolCalls?: AgentToolCall[] }
  | { role: 'tool'; toolCallId: string; toolName: string; content: string; images?: string[] };

export interface ParsedAgentResponse {
  text: string;
  reasoning?: string;
  toolCalls: AgentToolCall[];
  finishReason?: string;
}

function safeParseToolArgs(raw: unknown): { args: Record<string, unknown>; rawText: string } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return { args: obj, rawText: JSON.stringify(obj) };
  }
  const rawText = typeof raw === 'string' ? raw.trim() : '';
  if (!rawText) return { args: {}, rawText: '{}' };
  try {
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown>, rawText };
    }
    return { args: { _value: parsed }, rawText };
  } catch {
    return { args: { _parseError: 'invalid_json', _raw: rawText }, rawText };
  }
}

// 构建多轮 Tool-Calling 请求体（统一适配全部 6 种协议，并在需要时自动挂载 SoM 图片）
export function buildAgentRequestBody(
  protocol: ProviderProtocol,
  model: string,
  messages: AgentChatMessage[],
  tools: AgentToolDefinition[],
  options?: {
    maxTokens?: number;
    temperature?: number;
    disableThinking?: boolean;
  },
): Record<string, unknown> {
  const maxTokens = options?.maxTokens ?? 2048;
  const temperature = options?.temperature ?? 0.1;
  const disableThinking = options?.disableThinking ?? false;

  const systemText = messages
    .filter((m): m is Extract<AgentChatMessage, { role: 'system' }> => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n')
    .trim();
  const nonSystem = messages.filter((m) => m.role !== 'system');

  if (protocol === 'anthropic') {
    const anthropicMessages: Record<string, unknown>[] = [];
    for (const msg of nonSystem) {
      if (msg.role === 'user') {
        const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
        if (imgs.length > 0) {
          anthropicMessages.push({
            role: 'user',
            content: [
              ...imgs.map((url) => {
                const { mimeType, data } = parseImageDataUrl(url);
                return { type: 'image', source: { type: 'base64', media_type: mimeType, data } };
              }),
              { type: 'text', text: msg.content },
            ],
          });
        } else {
          anthropicMessages.push({ role: 'user', content: msg.content });
        }
      } else if (msg.role === 'assistant') {
        const blocks: Record<string, unknown>[] = [];
        if (msg.content.trim()) {
          blocks.push({ type: 'text', text: msg.content });
        }
        for (const tc of msg.toolCalls ?? []) {
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
        }
        anthropicMessages.push({ role: 'assistant', content: blocks.length ? blocks : msg.content });
      } else if (msg.role === 'tool') {
        const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
        const resultContent: unknown =
          imgs.length > 0
            ? [
                { type: 'text', text: msg.content },
                ...imgs.map((url) => {
                  const { mimeType, data } = parseImageDataUrl(url);
                  return { type: 'image', source: { type: 'base64', media_type: mimeType, data } };
                }),
              ]
            : msg.content;
        const block = { type: 'tool_result', tool_use_id: msg.toolCallId, content: resultContent };
        const prev = anthropicMessages[anthropicMessages.length - 1];
        if (prev && prev.role === 'user' && Array.isArray(prev.content) && (prev.content[0] as any)?.type === 'tool_result') {
          (prev.content as unknown[]).push(block);
        } else {
          anthropicMessages.push({ role: 'user', content: [block] });
        }
      }
    }
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      temperature,
      messages: anthropicMessages,
    };
    if (systemText) body.system = systemText;
    if (tools.length > 0) {
      body.tools = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }
    return body;
  }

  if (protocol === 'responses') {
    const input: Record<string, unknown>[] = [];
    for (const msg of nonSystem) {
      if (msg.role === 'user') {
        const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
        const content: unknown =
          imgs.length > 0
            ? [
                { type: 'input_text', text: msg.content },
                ...imgs.map((url) => {
                  parseImageDataUrl(url);
                  return { type: 'input_image', image_url: url.trim() };
                }),
              ]
            : msg.content;
        input.push({ role: 'user', content });
      } else if (msg.role === 'assistant') {
        if (msg.content.trim()) {
          input.push({ role: 'assistant', content: msg.content });
        }
        for (const tc of msg.toolCalls ?? []) {
          input.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.name,
            arguments: tc.rawArguments || JSON.stringify(tc.arguments),
          });
        }
      } else if (msg.role === 'tool') {
        input.push({
          type: 'function_call_output',
          call_id: msg.toolCallId,
          output: msg.content,
        });
        const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
        if (imgs.length > 0) {
          input.push({
            role: 'user',
            content: [
              { type: 'input_text', text: `[工具 ${msg.toolName} 返回的带红框编号标注截图（SoM）]` },
              ...imgs.map((url) => {
                parseImageDataUrl(url);
                return { type: 'input_image', image_url: url.trim() };
              }),
            ],
          });
        }
      }
    }
    const body: Record<string, unknown> = {
      model,
      input,
      stream: false,
      temperature,
      max_output_tokens: maxTokens,
    };
    if (systemText) body.instructions = systemText;
    if (tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      }));
    }
    return body;
  }

  if (protocol === 'gemini') {
    const contents: Record<string, unknown>[] = [];
    for (const msg of nonSystem) {
      if (msg.role === 'user') {
        const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
        const parts: Record<string, unknown>[] = [
          ...imgs.map((url) => {
            const { mimeType, data } = parseImageDataUrl(url);
            return { inline_data: { mime_type: mimeType, data } };
          }),
          { text: msg.content },
        ];
        contents.push({ role: 'user', parts });
      } else if (msg.role === 'assistant') {
        const parts: Record<string, unknown>[] = [];
        if (msg.content.trim()) parts.push({ text: msg.content });
        for (const tc of msg.toolCalls ?? []) {
          parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
        }
        if (parts.length > 0) contents.push({ role: 'model', parts });
      } else if (msg.role === 'tool') {
        let parsedResp: Record<string, unknown>;
        try {
          const obj = JSON.parse(msg.content);
          parsedResp = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : { result: obj };
        } catch {
          parsedResp = { result: msg.content };
        }
        const parts: Record<string, unknown>[] = [
          { functionResponse: { name: msg.toolName, response: parsedResp } },
        ];
        const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
        for (const url of imgs) {
          const { mimeType, data } = parseImageDataUrl(url);
          parts.push({ inline_data: { mime_type: mimeType, data } });
        }
        contents.push({ role: 'user', parts });
      }
    }
    const body: Record<string, unknown> = {
      contents,
      generationConfig: { temperature, maxOutputTokens: maxTokens },
    };
    if (systemText) {
      body.systemInstruction = { parts: [{ text: systemText }] };
    }
    if (tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ];
    }
    return body;
  }

  // OpenAI / GLM / MiniMax Chat Completions
  const chatMessages: Record<string, unknown>[] = [];
  if (systemText) {
    chatMessages.push({ role: 'system', content: systemText });
  }
  for (const msg of nonSystem) {
    if (msg.role === 'user') {
      const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
      if (imgs.length > 0) {
        chatMessages.push({
          role: 'user',
          content: [
            { type: 'text', text: msg.content },
            ...imgs.map((url) => {
              parseImageDataUrl(url);
              return { type: 'image_url', image_url: { url: url.trim() } };
            }),
          ],
        });
      } else {
        chatMessages.push({ role: 'user', content: msg.content });
      }
    } else if (msg.role === 'assistant') {
      const item: Record<string, unknown> = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        item.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.rawArguments || JSON.stringify(tc.arguments),
          },
        }));
      }
      chatMessages.push(item);
    } else if (msg.role === 'tool') {
      chatMessages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        name: msg.toolName,
        content: msg.content,
      });
      const imgs = msg.images?.filter((u) => u.trim().length > 0) ?? [];
      if (imgs.length > 0) {
        chatMessages.push({
          role: 'user',
          content: [
            {
              type: 'text',
              text: `[工具 ${msg.toolName} 返回的带红框编号标注截图（SoM），编号与上方 ui_nodes 一一对应]`,
            },
            ...imgs.map((url) => {
              parseImageDataUrl(url);
              return { type: 'image_url', image_url: { url: url.trim() } };
            }),
          ],
        });
      }
    }
  }
  const body: Record<string, unknown> = {
    model,
    messages: chatMessages,
    stream: false,
    temperature,
    max_tokens: maxTokens,
  };
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    body.tool_choice = 'auto';
  }
  if (protocol === 'glm') body.thinking = { type: 'enabled' };
  if (protocol === 'minimax') body.reasoning_split = true;
  if (disableThinking) body.thinking = { type: 'disabled' };
  return body;
}

// 兜底：若不支持原生 tool_calls 的模型在正文中输出了 JSON 工具调用，尝试提取
export function extractFallbackToolCallsFromText(
  text: string,
  allowedToolNames?: Set<string>,
): AgentToolCall[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return [];
  try {
    const obj = JSON.parse(candidate.slice(start, end + 1));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
    const rec = obj as Record<string, unknown>;
    const toolName =
      typeof rec.tool === 'string'
        ? rec.tool
        : typeof rec.name === 'string'
          ? rec.name
          : typeof rec.action === 'string'
            ? rec.action
            : '';
    if (!toolName) return [];
    if (allowedToolNames && !allowedToolNames.has(toolName)) return [];
    let argsObj: Record<string, unknown>;
    if (rec.arguments && typeof rec.arguments === 'object' && !Array.isArray(rec.arguments)) {
      argsObj = rec.arguments as Record<string, unknown>;
    } else if (rec.args && typeof rec.args === 'object' && !Array.isArray(rec.args)) {
      argsObj = rec.args as Record<string, unknown>;
    } else {
      const rest: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (k !== 'tool' && k !== 'name' && k !== 'action') rest[k] = v;
      }
      argsObj = rest;
    }
    return [
      {
        id: `fallback_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: toolName,
        arguments: argsObj,
        rawArguments: JSON.stringify(argsObj),
      },
    ];
  } catch {
    return [];
  }
}

// 解析 6 种协议的多轮 Tool-Calling 响应
export function parseAgentResponse(
  protocol: ProviderProtocol,
  data: any,
  allowedToolNames?: Set<string>,
): ParsedAgentResponse {
  throwApiError(data);
  let text = '';
  let reasoning: string | undefined;
  let finishReason: string | undefined;
  const toolCalls: AgentToolCall[] = [];

  if (protocol === 'anthropic') {
    finishReason = data?.stop_reason;
    const textParts: string[] = [];
    const reasoningParts: string[] = [];
    for (const block of data?.content ?? []) {
      if (block?.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      } else if (block?.type === 'thinking' && typeof block.thinking === 'string') {
        reasoningParts.push(block.thinking);
      } else if (block?.type === 'tool_use' && typeof block.name === 'string') {
        const { args, rawText } = safeParseToolArgs(block.input);
        toolCalls.push({
          id: typeof block.id === 'string' ? block.id : `tc_${toolCalls.length + 1}`,
          name: block.name,
          arguments: args,
          rawArguments: rawText,
        });
      }
    }
    text = textParts.join('').trim();
    if (reasoningParts.length > 0) reasoning = reasoningParts.join('\n').trim();
  } else if (protocol === 'responses') {
    finishReason =
      data?.status === 'incomplete' ? data?.incomplete_details?.reason ?? 'incomplete' : data?.status;
    const textParts: string[] = [];
    for (const item of data?.output ?? []) {
      if (item?.type === 'message') {
        for (const part of item.content ?? []) {
          if (part?.type === 'output_text' && typeof part.text === 'string') {
            textParts.push(part.text);
          }
        }
      } else if (item?.type === 'function_call' && typeof item.name === 'string') {
        const { args, rawText } = safeParseToolArgs(item.arguments);
        toolCalls.push({
          id: typeof item.call_id === 'string' ? item.call_id : typeof item.id === 'string' ? item.id : `tc_${toolCalls.length + 1}`,
          name: item.name,
          arguments: args,
          rawArguments: rawText,
        });
      }
    }
    text = (typeof data?.output_text === 'string' && data.output_text.trim() ? data.output_text : textParts.join('')).trim();
  } else if (protocol === 'gemini') {
    if (data?.promptFeedback?.blockReason) {
      throw new Error(`模型拒绝了请求 (${data.promptFeedback.blockReason})`);
    }
    finishReason = data?.candidates?.[0]?.finishReason;
    const textParts: string[] = [];
    const reasoningParts: string[] = [];
    for (const part of data?.candidates?.[0]?.content?.parts ?? []) {
      if (part?.thought && typeof part.text === 'string') {
        reasoningParts.push(part.text);
      } else if (typeof part?.text === 'string') {
        textParts.push(part.text);
      } else if (part?.functionCall && typeof part.functionCall.name === 'string') {
        const { args, rawText } = safeParseToolArgs(part.functionCall.args);
        toolCalls.push({
          id: `gemini_tc_${toolCalls.length + 1}_${Date.now()}`,
          name: part.functionCall.name,
          arguments: args,
          rawArguments: rawText,
        });
      }
    }
    text = textParts.join('').trim();
    if (reasoningParts.length > 0) reasoning = reasoningParts.join('\n').trim();
  } else {
    const choice = data?.choices?.[0];
    finishReason = choice?.finish_reason;
    const msg = choice?.message ?? {};
    if (typeof msg.content === 'string') {
      text = msg.content.trim();
    } else if (Array.isArray(msg.content)) {
      text = msg.content
        .filter((p: any) => p?.type === 'text' && typeof p.text === 'string')
        .map((p: any) => p.text)
        .join('')
        .trim();
    }
    if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) {
      reasoning = msg.reasoning_content.trim();
    }
    for (const tc of msg.tool_calls ?? []) {
      const fn = tc?.function;
      if (fn && typeof fn.name === 'string') {
        const { args, rawText } = safeParseToolArgs(fn.arguments);
        toolCalls.push({
          id: typeof tc.id === 'string' ? tc.id : `tc_${toolCalls.length + 1}`,
          name: fn.name,
          arguments: args,
          rawArguments: rawText,
        });
      }
    }
  }

  const finalToolCalls =
    toolCalls.length > 0 ? toolCalls : extractFallbackToolCallsFromText(text, allowedToolNames);

  return {
    text,
    reasoning,
    toolCalls: finalToolCalls,
    finishReason,
  };
}

// SSE 按空行分隔事件；保留跨字节分片、CRLF、多行 data 和没有末尾换行的最后事件。
export async function* readSseEvents(read: () => Promise<ReadableStreamReadResult<Uint8Array>>) {
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  while (true) {
    const { done, value } = await read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    while (buffer) {
      const separator = /\r\n|[\r\n]/.exec(buffer);
      if (!separator && !done) break;
      if (!done && separator?.[0] === '\r' && separator.index === buffer.length - 1) break;
      const line = separator ? buffer.slice(0, separator.index) : buffer;
      buffer = separator ? buffer.slice(separator.index + separator[0].length) : '';
      if (line === '') {
        if (data.length) yield data.join('\n');
        data = [];
      } else if (line === 'data' || line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (done) {
      if (data.length) yield data.join('\n');
      return;
    }
  }
}
