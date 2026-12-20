import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEndpoint, buildRequestBody, parseImageDataUrl, readResponseText, parseStreamEvent, readSseEvents } from '../src/lib/provider-protocol.ts';
import { callVisionModel, generateWeeklyReport, getVisionProvider, polishReport, streamModelText, testModelConnection } from '../src/lib/glm.ts';

const content = '完成中文周报';
const provider = (protocol = 'openai', patch = {}) => ({
  id: 'custom', name: '自定义', protocol, apiKey: 'fixture-key', model: 'test-model',
  baseUrl: 'https://models.example/v1', endpointMode: 'base', ...patch,
});
const settings = (p) => ({ providers: [p], activeProviderId: p.id });
const event = (data) => `data: ${JSON.stringify(data)}\r\n\r\n`;
const responseBody = (protocol, text = content) => {
  if (protocol === 'responses') return { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] };
  if (protocol === 'anthropic') return { content: [{ type: 'text', text }], stop_reason: 'end_turn' };
  if (protocol === 'gemini') return { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] };
  return { choices: [{ message: { content: text }, finish_reason: 'stop' }] };
};
const streamBody = (protocol) => {
  if (protocol === 'responses') return event({ type: 'response.reasoning_summary_text.delta', delta: '思考' })
    + event({ type: 'response.output_text.delta', delta: content }) + event({ type: 'response.completed' });
  if (protocol === 'anthropic') return event({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '思考' } })
    + event({ type: 'content_block_delta', delta: { type: 'text_delta', text: content } })
    + event({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + event({ type: 'message_stop' });
  if (protocol === 'gemini') return event({ candidates: [{ content: { parts: [{ text: '思考', thought: true }, { text: content }] }, finishReason: 'STOP' }] });
  return event({ choices: [{ delta: { content, reasoning_content: '思考' }, finish_reason: 'stop' }] }) + 'data: [DONE]';
};
function byteStream(text, onCancel = () => {}) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset === bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + 2));
      offset = Math.min(offset + 2, bytes.length);
    },
    cancel: onCancel,
  });
}

test('端点模式保留旧配置并按协议拼接，Gemini 同时支持生成和测试', () => {
  for (const [protocol, suffix] of [['openai', '/chat/completions'], ['responses', '/responses'], ['anthropic', '/messages']]) {
    assert.equal(buildEndpoint(provider(protocol)), `https://models.example/v1${suffix}`);
    assert.equal(buildEndpoint(provider(protocol, { endpointMode: 'full', baseUrl: 'https://models.example/custom?q=1' })), 'https://models.example/custom?q=1');
  }
  assert.equal(buildEndpoint(provider('openai', { endpointMode: undefined, builtin: false })), 'https://models.example/v1');
  assert.equal(buildEndpoint(provider('glm', { endpointMode: undefined, builtin: true })), 'https://models.example/v1/chat/completions');
  const gemini = provider('gemini', { baseUrl: 'https://models.example/v1beta?project=one', model: 'models/gemini-test' });
  assert.equal(buildEndpoint(gemini), 'https://models.example/v1beta/models/gemini-test:generateContent?project=one');
  assert.equal(buildEndpoint(gemini, true), 'https://models.example/v1beta/models/gemini-test:streamGenerateContent?project=one&alt=sse');
  assert.equal(buildEndpoint({ ...gemini, endpointMode: 'full', baseUrl: buildEndpoint(gemini, true) }), buildEndpoint(gemini));
});

test('请求体只包含对应协议字段，原有 GLM/MiniMax 私有字段保留', () => {
  const responses = buildRequestBody('responses', 'test', 'prompt', true);
  assert.equal(responses.max_output_tokens, 32768);
  assert.deepEqual(responses.input, [{ role: 'user', content: 'prompt' }]);
  assert.equal(responses.messages, undefined);
  const gemini = buildRequestBody('gemini', 'test', 'prompt', false);
  assert.deepEqual(gemini.contents, [{ role: 'user', parts: [{ text: 'prompt' }] }]);
  assert.deepEqual(gemini.generationConfig, { temperature: 1, maxOutputTokens: 64 });
  assert.equal(gemini.stream, undefined);
  assert.deepEqual(buildRequestBody('glm', 'test', 'prompt', true).thinking, { type: 'enabled' });
  assert.equal(buildRequestBody('minimax', 'test', 'prompt', true).reasoning_split, true);
});

test('关闭思考时 GLM、OpenAI 兼容、MiniMax 请求体带 thinking disabled，其他协议不加', () => {
  for (const protocol of ['glm', 'openai', 'minimax']) {
    assert.deepEqual(buildRequestBody(protocol, 'test', 'prompt', true, 100, true).thinking, { type: 'disabled' });
  }
  assert.equal(buildRequestBody('openai', 'test', 'prompt', true).thinking, undefined);
  for (const protocol of ['responses', 'anthropic', 'gemini']) {
    assert.equal(buildRequestBody(protocol, 'test', 'prompt', true, 100, true).thinking, undefined);
  }
});

test('流式生成按服务商设置关闭思考', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let thinking;
  globalThis.fetch = async (_url, init) => {
    thinking = JSON.parse(init.body).thinking;
    return new Response(byteStream(streamBody('openai')), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  await generateWeeklyReport(settings(provider('openai', { disableThinking: true })), '{{commits}}', '提交', '');
  assert.deepEqual(thinking, { type: 'disabled' });
});

test('404 错误给出实际请求地址和地址模式提示', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(
    testModelConnection(settings(provider('openai', { endpointMode: 'full', baseUrl: 'https://ark.example/api/v3' }))),
    (error) => error.message.includes('POST https://ark.example/api/v3') && error.message.includes('地址模式'),
  );
});

for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) {
  test(`${protocol}：连接测试、流式生成、润色共用协议和自定义配置`, async (t) => {
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    const p = provider(protocol, { customHeaders: '{"x-session":"{{sessionId}}","x-vendor":"fixture"}', customBody: '{"temperature":null,"vendor_option":true}' });
    let calls = 0;
    const sessions: string[] = [];
    globalThis.fetch = async (url, init) => {
      calls++;
      const headers = new Headers(init.headers);
      const body = JSON.parse(init.body);
      sessions.push(headers.get('x-session'));
      assert.equal(headers.get('x-vendor'), 'fixture');
      assert.equal(headers.get(protocol === 'anthropic' ? 'x-api-key' : protocol === 'gemini' ? 'x-goog-api-key' : 'authorization'), protocol === 'anthropic' || protocol === 'gemini' ? 'fixture-key' : 'Bearer fixture-key');
      assert.equal(body.vendor_option, true);
      assert.equal(body.temperature, undefined);
      const streaming = protocol === 'gemini' ? String(url).includes(':streamGenerateContent') : body.stream;
      if (streaming) return new Response(byteStream(streamBody(protocol)), { headers: { 'Content-Type': 'text/event-stream' } });
      return Response.json(responseBody(protocol));
    };
    assert.equal((await testModelConnection(settings(p))).providerName, '自定义');
    let reasoning = '';
    assert.equal(await generateWeeklyReport(settings(p), '{{commits}}', '提交', '', undefined, (text) => { reasoning = text; }, undefined, 'report-session'), content);
    assert.equal(reasoning, '思考');
    assert.equal(await polishReport(settings(p), content, ['中文'], undefined, 'report-session'), content);
    assert.deepEqual(sessions.slice(1), ['report-session', 'report-session']);
    assert.equal(calls, 3);
  });
}

test('无鉴权本地提供商允许空 Key', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    assert.equal(new Headers(init.headers).has('authorization'), false);
    return Response.json(responseBody('openai'));
  };
  await testModelConnection(settings(provider('openai', { authMode: 'none', apiKey: '' })));
});

test('SSE 支持多行 data、跨 CRLF 分片和没有末尾空行的最后事件', async () => {
  const reader = byteStream(': heartbeat\r\nevent: message\r\ndata: {"text":\r\ndata: "中文"}\r\n\r\ndata: [DONE]').getReader();
  const chunks: string[] = [];
  for await (const value of readSseEvents(() => reader.read())) chunks.push(value);
  assert.deepEqual(chunks, ['{"text":\n"中文"}', '[DONE]']);
});

test('四种协议保留截断和服务端错误，协议不匹配不判成功', () => {
  for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) {
    assert.throws(() => readResponseText(protocol, { error: { message: '余额不足' } }), /余额不足/);
    assert.throws(() => readResponseText(protocol, { status: 'ok' }), /没有返回正文|未正常完成/);
    assert.throws(() => parseStreamEvent(protocol, '{"error":{"message":"服务不可用"}}', ''), /服务不可用/);
  }
  const fixtures = [
    ['openai', { choices: [{ message: { content }, finish_reason: 'length' }] }],
    ['anthropic', { content: [{ type: 'text', text: content }], stop_reason: 'max_tokens' }],
    ['responses', { ...responseBody('responses'), status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }],
    ['gemini', { candidates: [{ content: { parts: [{ text: content }] }, finishReason: 'MAX_TOKENS' }] }],
  ];
  for (const [protocol, body] of fixtures) assert.throws(() => readResponseText(protocol, body), (error) => /截断/.test(error.message) && error.partialContent === content);
});

test('流式服务端错误不会被 JSON 异常处理吞掉，并取消读取', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let cancelled = false;
  globalThis.fetch = async () => new Response(byteStream(event({ error: { message: '上游已断开' } }) + ': remains open', () => { cancelled = true; }));
  await assert.rejects(generateWeeklyReport(settings(provider()), '{{commits}}', '', ''), /上游已断开/);
  assert.equal(cancelled, true);
});

test('没有结束标志的流不会把部分正文当作成功结果', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response(byteStream(event({ choices: [{ delta: { content } }] })));
  await assert.rejects(generateWeeklyReport(settings(provider()), '{{commits}}', '', ''), (error) => /中途结束/.test(error.message) && error.partialContent === content);
});

const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('多模态图片请求体按协议组装，纯文本调用与空图片数组完全不变', () => {
  // 空数组与省略 images 产物必须完全一致
  for (const protocol of ['openai', 'glm', 'minimax', 'responses', 'anthropic', 'gemini']) {
    assert.deepEqual(
      buildRequestBody(protocol, 'test', 'hello', false, 64, false, []),
      buildRequestBody(protocol, 'test', 'hello', false, 64, false),
    );
  }

  // OpenAI / GLM / MiniMax
  for (const protocol of ['openai', 'glm', 'minimax']) {
    const body = buildRequestBody(protocol, 'v-model', '找按钮', false, 512, true, [SAMPLE_JPEG]);
    assert.deepEqual(body.messages, [
      {
        role: 'user',
        content: [
          { type: 'text', text: '找按钮' },
          { type: 'image_url', image_url: { url: SAMPLE_JPEG } },
        ],
      },
    ]);
    assert.deepEqual(body.thinking, { type: 'disabled' });
  }

  // Responses
  const responsesBody = buildRequestBody('responses', 'gpt-5', '找按钮', false, 512, false, [SAMPLE_JPEG, SAMPLE_PNG]);
  assert.deepEqual(responsesBody.input, [
    {
      role: 'user',
      content: [
        { type: 'input_text', text: '找按钮' },
        { type: 'input_image', image_url: SAMPLE_JPEG },
        { type: 'input_image', image_url: SAMPLE_PNG },
      ],
    },
  ]);

  // Anthropic
  const anthropicBody = buildRequestBody('anthropic', 'claude-sonnet', '找按钮', false, 512, false, [SAMPLE_PNG]);
  assert.deepEqual(anthropicBody.messages, [
    {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
        { type: 'text', text: '找按钮' },
      ],
    },
  ]);

  // Gemini
  const geminiBody = buildRequestBody('gemini', 'gemini-2.5-flash', '找按钮', false, 512, false, [SAMPLE_JPEG]);
  assert.deepEqual(geminiBody.contents, [
    {
      role: 'user',
      parts: [
        { inline_data: { mime_type: 'image/jpeg', data: '/9j/4AAQSkZJRg==' } },
        { text: '找按钮' },
      ],
    },
  ]);

  // 非法 data URL 直接抛错
  assert.throws(() => parseImageDataUrl('https://example.com/a.png'), /图片格式无效/);
  assert.throws(() => buildRequestBody('openai', 'v', 'p', false, 64, false, ['not-a-data-url']), /图片格式无效/);
});

test('getVisionProvider 默认跟随在用模型，支持独立选择提供商与覆盖模型名', () => {
  const p1 = provider('openai', { id: 'p1', name: '主力', model: 'deepseek-v4-1-flash' });
  const p2 = provider('responses', { id: 'p2', name: 'GPT', model: 'gpt-4.1' });

  const defaultVision = getVisionProvider({ providers: [p1, p2], activeProviderId: 'p1' });
  assert.equal(defaultVision?.id, 'p1');
  assert.equal(defaultVision?.model, 'deepseek-v4-1-flash');

  const explicitVision = getVisionProvider({ providers: [p1, p2], activeProviderId: 'p1', visionProviderId: 'p2' });
  assert.equal(explicitVision?.id, 'p2');
  assert.equal(explicitVision?.model, 'gpt-4.1');

  const overrideModel = getVisionProvider({
    providers: [p1, p2],
    activeProviderId: 'p1',
    visionProviderId: 'p2',
    visionModel: 'gpt-5-mini',
  });
  assert.equal(overrideModel?.id, 'p2');
  assert.equal(overrideModel?.model, 'gpt-5-mini');
});

test('streamModelText 与 callVisionModel 支持带图请求并走看图模型配置', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const seenBodies: any[] = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    seenBodies.push(body);
    if (body.stream) {
      return new Response(byteStream(streamBody('openai')), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return Response.json(responseBody('responses', '{"ok":true}'));
  };

  const p1 = provider('openai', { id: 'p1', name: '主力', model: 'deepseek-v4-1-flash' });
  const p2 = provider('responses', { id: 'p2', name: 'GPT看图', model: 'gpt-4.1' });
  const cfg = { providers: [p1, p2], activeProviderId: 'p1', visionProviderId: 'p2' };

  const streamed = await streamModelText(cfg, '看图总结', { images: [SAMPLE_JPEG] });
  assert.equal(streamed.content, content);
  assert.equal(seenBodies[0].model, 'deepseek-v4-1-flash');
  assert.equal(seenBodies[0].messages[0].content[1].type, 'image_url');

  const visionRes = await callVisionModel(cfg, '返回坐标', [SAMPLE_JPEG]);
  assert.equal(visionRes.text, '{"ok":true}');
  assert.equal(visionRes.model, 'gpt-4.1');
  assert.equal(seenBodies[1].model, 'gpt-4.1');
  assert.equal(seenBodies[1].input[0].content[1].type, 'input_image');
});
