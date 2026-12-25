import assert from 'node:assert/strict';
import { setupMockExtensionApi } from './core/env/mockApi.ts';
import {
  healStreamingMarkdown,
  splitMarkdownBlocks,
} from './features/ai-chat/streamdown.ts';
import {
  appendNode,
  createEmptyThread,
  getActivePath,
  getAncestorMessages,
  switchBranch,
} from './features/ai-chat/tree.ts';
import { parseThreadRecord } from './features/ai-chat/schema.ts';
import { createMemoryChatStorage } from './features/ai-chat/storage.ts';
import { diagnoseChatError } from './features/ai-chat/errors.ts';
import { parseDocumentFile } from './features/ai-chat/pdf.ts';
import { uiMessagesToModelMessages } from './features/ai-chat/transport.ts';
import { detectSearchQuery } from './entrypoints/content/composables/useSearchEnhance.ts';
import { detectVideoPage } from './entrypoints/content/composables/useVideoSummary.ts';
import { getMessageText } from './features/ai-chat/types.ts';

setupMockExtensionApi();
const { createChatRuntime } = await import('./features/ai-chat/runtime.ts');

console.log('=== [AI Chat Verification] 验证 ai-chat 模块核心能力 ===\n');

// 1. Streamdown 未闭合流式语法愈合与块级切分
console.log('1. 测试 Streamdown 防闪烁愈合与 AST 块级切分...');
assert.equal(
  healStreamingMarkdown('```ts\nconst x = 1;'),
  '```ts\nconst x = 1;\n```',
  '未闭合代码块应自动补齐结尾围栏',
);
assert.equal(
  healStreamingMarkdown('这里有 **未闭合加粗'),
  '这里有 **未闭合加粗**',
  '未闭合粗体应自动闭合',
);
assert.equal(
  healStreamingMarkdown('行内 `const a = 1'),
  '行内 `const a = 1`',
  '未闭合行内代码应自动闭合',
);
assert.equal(
  healStreamingMarkdown('$$\nE = mc^2'),
  '$$\nE = mc^2\n$$',
  '未闭合公式块应自动闭合',
);
assert.equal(
  healStreamingMarkdown('查看 [文档](https://example.com'),
  '查看 [文档](streamdown:incomplete-link)',
  '未闭合链接应由 remend 愈合为 streamdown:incomplete-link 占位符',
);

const blocks = splitMarkdownBlocks(
  '第一段内容\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n第二段内容',
);
assert.equal(blocks.length, 3, '包含空行的代码块必须保持为同一个完整块');
assert.ok(blocks[1].includes('const a = 1;\n\nconst b = 2;'), '代码块内空行不得被拆分');
console.log('✓ Streamdown 语法愈合与块级切分验证通过！');

// 2. 树状分支数据结构与切换
console.log('\n2. 测试树状消息分支与 < 1 / 2 > 切换...');
const tree = createEmptyThread({ id: 't-1', title: '分支测试' });
const u1 = appendNode(tree, null, {
  id: 'u1',
  role: 'user',
  parts: [{ type: 'text', text: '问题 A', state: 'done' }],
  createdAt: 1,
});
const a1 = appendNode(tree, u1.id, {
  id: 'a1',
  role: 'assistant',
  parts: [{ type: 'text', text: '回答 A-1', state: 'done' }],
  createdAt: 2,
});
const a2 = appendNode(tree, u1.id, {
  id: 'a2',
  role: 'assistant',
  parts: [{ type: 'text', text: '回答 A-2', state: 'done' }],
  createdAt: 3,
});

let path = getActivePath(tree);
assert.equal(path.length, 2);
assert.equal(path[1].node.id, a2.id, '追加分支后默认切换到最新分支');
assert.equal(path[1].branch.count, 2);
assert.equal(path[1].branch.index, 1);

assert.equal(switchBranch(tree, a2.id, 'prev'), true);
path = getActivePath(tree);
assert.equal(path[1].node.id, a1.id, '切换回上一分支应回到 a1');
assert.equal(path[1].branch.index, 0);

const ancestors = getAncestorMessages(tree, a1.id);
assert.equal(ancestors.length, 2);
assert.equal(getMessageText(ancestors[0]), '问题 A');

const parsed = parseThreadRecord(tree);
assert.ok(parsed !== null, 'Zod 边界校验必须通过合法 ThreadRecord');
assert.equal(parseThreadRecord({ invalid: true }), null, '损坏记录必须被 Zod 安全拒绝');
console.log('✓ 树状分支、祖先链提取与 Zod 校验验证通过！');

// 3. 多会话并发后台流式生成 + 独立 Abort + 分支编辑/重新生成 + 离线持久化
console.log('\n3. 测试多会话并发后台生成、独立中止与持久化恢复...');
const storage = createMemoryChatStorage();
let callCount = 0;

const mockConcurrentTransport = {
  id: 'test-concurrent',
  name: 'Test Concurrent Transport',
  async run(req) {
    callCount += 1;
    const runIndex = callCount;
    req.emit({ type: 'reasoning-delta', delta: `思考#${runIndex}` });
    req.emit({
      type: 'tool-call-start',
      toolCallId: `tc-${runIndex}`,
      toolName: 'web_search',
      args: { query: 'test' },
    });
    await new Promise((r) => setTimeout(r, 40));
    if (req.signal.aborted) return;
    req.emit({
      type: 'tool-call-result',
      toolCallId: `tc-${runIndex}`,
      result: { items: [{ title: 'Result 1' }] },
    });
    req.emit({ type: 'text-delta', delta: `回复#${runIndex}: ` });
    await new Promise((r) => setTimeout(r, 40));
    if (req.signal.aborted) return;
    req.emit({ type: 'text-delta', delta: '完成' });
    req.emit({
      type: 'finish',
      usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
    });
  },
};

const runtime = createChatRuntime({
  storage,
  transport: mockConcurrentTransport,
  defaultModel: 'test-model',
});
await runtime.hydrate();

const threadA = runtime.currentThread.value;
const threadB = await runtime.createThread({ title: '并发会话 B' });

// 同时在两个会话中发起流式生成，且在 A 生成中途切到 B
const pA = runtime.sendMessage('你好 A', { threadId: threadA.id });
runtime.selectThread(threadB.id);
const pB = runtime.sendMessage('你好 B', { threadId: threadB.id });

// 两个会话互不干扰地并行完成
await Promise.all([pA, pB]);

const pathA = runtime.getThreadActivePath(threadA.id);
const pathB = runtime.getThreadActivePath(threadB.id);
assert.equal(pathA.length, 2, '会话 A 后台应完整收到 2 条消息');
assert.equal(pathB.length, 2, '会话 B 前台应完整收到 2 条消息');
assert.ok(getMessageText(pathA[1].message).includes('完成'), '会话 A 后台流式文本应完整');
assert.ok(getMessageText(pathB[1].message).includes('完成'), '会话 B 流式文本应完整');
assert.ok(
  pathA[1].message.parts.some((p) => p.type === 'tool-call' && p.state === 'output-available'),
  'Generative UI ToolCallPart 应进入 output-available 状态',
);

// 测试重新生成创建分支
await runtime.regenerateMessage(pathB[1].node.id, { threadId: threadB.id });
const pathBAfterRegen = runtime.getThreadActivePath(threadB.id);
assert.equal(pathBAfterRegen[1].branch.count, 2, '重新生成应产生第 2 个助手分支');

// 测试编辑用户消息创建分支
await runtime.editMessageAndBranch(pathB[0].node.id, '修改后的问题 B', { threadId: threadB.id });
const pathBAfterEdit = runtime.getThreadActivePath(threadB.id);
assert.equal(pathBAfterEdit[0].branch.count, 2, '编辑用户消息应产生第 2 个用户分支');
assert.equal(getMessageText(pathBAfterEdit[0].message), '修改后的问题 B');

// 测试重新水合（模拟刷新页面恢复离线持久化数据）
const runtime2 = createChatRuntime({ storage, transport: mockConcurrentTransport });
await runtime2.hydrate();
assert.equal(runtime2.threads.value.length, 2, '刷新后应从离线存储恢复 2 个会话');
console.log('✓ 多会话并发后台生成、分支编辑/重试与持久化恢复验证通过！');

// 4. 企业级错误诊断与恢复策略校验 (全分类覆盖)
console.log('\n4. 测试企业级错误诊断 (401/403/404/429/500/502/503/Failed to fetch/缺失 Key/未知错误)...');
const err401 = diagnoseChatError(new Error('HTTP 401 Unauthorized'));
assert.equal(err401.code, 'AUTH_ERROR');
assert.equal(err401.retryable, false);
assert.equal(err401.action, 'open-settings');

const err403 = diagnoseChatError({ message: 'Forbidden', statusCode: 403 });
assert.equal(err403.code, 'AUTH_ERROR');
assert.equal(err403.retryable, false);
assert.equal(err403.action, 'open-settings');

const err404 = diagnoseChatError(new Error('Model not found (404)'));
assert.equal(err404.code, 'MODEL_NOT_FOUND');
assert.equal(err404.retryable, false);
assert.equal(err404.action, 'open-settings');

const err429 = diagnoseChatError(new Error('HTTP 429 Too Many Requests'));
assert.equal(err429.code, 'RATE_LIMITED');
assert.equal(err429.retryable, true);
assert.equal(err429.action, 'retry');

const err500 = diagnoseChatError(new Error('Internal Server Error 500'));
assert.equal(err500.code, 'GATEWAY_ERROR');
assert.equal(err500.retryable, true);
assert.equal(err500.action, 'open-settings');

const err502 = diagnoseChatError(new Error('API 请求失败 [HTTP 502]'));
assert.equal(err502.code, 'GATEWAY_ERROR');
assert.equal(err502.retryable, true);
assert.equal(err502.action, 'open-settings');

const err503 = diagnoseChatError(new Error('503 Service Unavailable'));
assert.equal(err503.code, 'GATEWAY_ERROR');
assert.equal(err503.retryable, true);
assert.equal(err503.action, 'open-settings');

const errNetwork = diagnoseChatError(new TypeError('Failed to fetch'));
assert.equal(errNetwork.code, 'NETWORK_ERROR');
assert.equal(errNetwork.retryable, true);
assert.equal(errNetwork.action, 'open-settings');

const errMissingKeyZh = diagnoseChatError(new Error('未配置 API 密钥'));
assert.equal(errMissingKeyZh.code, 'MISSING_API_KEY');
assert.equal(errMissingKeyZh.retryable, false);
assert.equal(errMissingKeyZh.action, 'open-settings');

const errMissingKeyEn = diagnoseChatError(new Error('API key is missing'));
assert.equal(errMissingKeyEn.code, 'MISSING_API_KEY');
assert.equal(errMissingKeyEn.action, 'open-settings');

const errUnknown = diagnoseChatError(new Error('Unexpected JSON parse failure'));
assert.equal(errUnknown.code, 'UNKNOWN_ERROR');
assert.equal(errUnknown.message, 'Unexpected JSON parse failure');
assert.equal(errUnknown.retryable, true);
assert.equal(errUnknown.action, 'retry');
console.log('✓ 企业级错误诊断全分类与恢复动作映射验证通过！');

// 5. 多模态附件消息协议、contextRounds 截断与搜索引擎识别校验
console.log('\n5. 测试多模态图片/文档附件协议、contextRounds 截断与搜索引擎查询识别...');
const longDocText = 'A'.repeat(13000);
const multimodalMsgs = uiMessagesToModelMessages(
  [
    {
      id: 'm1',
      role: 'user',
      createdAt: Date.now(),
      parts: [
        {
          type: 'file',
          filename: 'chart.png',
          mediaType: 'image/png',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        },
        {
          type: 'file',
          filename: 'spec.md',
          mediaType: 'text/markdown',
          textContent: `# Spec\nhello\n${longDocText}`,
        },
        { type: 'text', text: '请分析这张图和文档', state: 'done' },
      ],
    },
  ],
  '你是助手',
);
assert.equal(multimodalMsgs.length, 2, '应包含 system + multimodal user 消息');
assert.equal(multimodalMsgs[0].role, 'system');
assert.equal(multimodalMsgs[0].content, '你是助手');
assert.ok(Array.isArray(multimodalMsgs[1].content), '带图片附件的用户消息应转为多模态数组');
const userContentParts = multimodalMsgs[1].content;
assert.equal(userContentParts.length, 2, '应包含 1 个 image part 和 1 个合并后的 text part');
assert.deepEqual(userContentParts[0], {
  type: 'image',
  image: 'data:image/png;base64,iVBORw0KGgo=',
  mediaType: 'image/png',
});
assert.equal(userContentParts[1].type, 'text');
assert.ok(userContentParts[1].text.includes('请分析这张图和文档'), '应保留用户提问文本');
assert.ok(userContentParts[1].text.includes('[附件: spec.md]'), '应包含文本附件标题标记');
assert.ok(
  userContentParts[1].text.length < 12500,
  '超长文本附件应被截断在 12000 字符上限附近',
);

// contextRounds 截断校验：保留 systemPrompt 并裁剪旧轮次
const multiTurnHistory = [];
for (let i = 1; i <= 5; i += 1) {
  multiTurnHistory.push(
    {
      id: `hist-u-${i}`,
      role: 'user',
      createdAt: i * 10,
      parts: [{ type: 'text', text: `问题 ${i}`, state: 'done' }],
    },
    {
      id: `hist-a-${i}`,
      role: 'assistant',
      createdAt: i * 10 + 1,
      parts: [{ type: 'text', text: `回答 ${i}`, state: 'done' }],
    },
  );
}
const slicedMsgs = uiMessagesToModelMessages(multiTurnHistory, '系统提示词', 2);
assert.equal(slicedMsgs.length, 5, 'contextRounds=2 应保留 1 条 system + 最近 4 条消息');
assert.equal(slicedMsgs[0].role, 'system');
assert.equal(slicedMsgs[0].content, '系统提示词');
assert.equal(slicedMsgs[1].content, '问题 4', '旧轮次 (1~3) 应被裁剪，从第 4 轮开始保留');
assert.equal(slicedMsgs[4].content, '回答 5', '最新助手回复应完整保留');

const unslicedMsgs = uiMessagesToModelMessages(multiTurnHistory, '系统提示词', 0);
assert.equal(unslicedMsgs.length, 11, 'contextRounds=0 应保留全部 10 条历史消息 + 1 条 system');

assert.equal(
  detectSearchQuery('https://www.google.com/search?q=vercel+ai+sdk')?.query,
  'vercel ai sdk',
);
assert.equal(
  detectSearchQuery('https://www.bing.com/search?q=monica+ai')?.engine,
  'Bing',
);
assert.equal(
  detectSearchQuery('https://www.baidu.com/s?wd=vue3')?.engine,
  'Baidu',
);
assert.equal(detectSearchQuery('https://github.com/vercel/ai'), null);
assert.equal(
  detectVideoPage('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.platform,
  'YouTube',
);
assert.equal(
  detectVideoPage('https://www.bilibili.com/video/BV1xx411c7mD/')?.platform,
  'Bilibili',
);
assert.equal(detectVideoPage('https://example.com'), null);
console.log('✓ 多模态附件协议、contextRounds 截断、搜索引擎与视频页面识别验证通过！');

// 6. 单会话并发 Abort 隔离校验
console.log('\n6. 测试多会话并发 Abort 隔离 (中止会话 A 不影响会话 B)...');
const abortStorage = createMemoryChatStorage();
const abortSignals = new Map();
let startedCount = 0;
let resolveBothStarted;
const bothStarted = new Promise((resolve) => {
  resolveBothStarted = resolve;
});

const abortIsolationTransport = {
  id: 'test-abort-isolation',
  name: 'Test Abort Isolation Transport',
  async run(req) {
    abortSignals.set(req.threadId, req.signal);
    req.emit({ type: 'text-delta', delta: `开始(${req.threadId}):` });
    startedCount += 1;
    if (startedCount === 2) {
      resolveBothStarted();
    }
    await new Promise((r) => setTimeout(r, 80));
    if (req.signal.aborted) {
      // 模拟中止后残留迟到事件，验证 runtime 会忽略它
      req.emit({ type: 'text-delta', delta: '不应出现的迟到片段' });
      return;
    }
    req.emit({ type: 'text-delta', delta: '完整结束' });
    req.emit({
      type: 'finish',
      usage: { promptTokens: 5, completionTokens: 12, totalTokens: 17 },
    });
  },
};

const abortRuntime = createChatRuntime({
  storage: abortStorage,
  transport: abortIsolationTransport,
  defaultModel: 'test-model',
});
await abortRuntime.hydrate();

const isoThreadA = abortRuntime.currentThread.value;
const isoThreadB = await abortRuntime.createThread({ title: '并发隔离 B' });

const runA = abortRuntime.sendMessage('并发任务 A', { threadId: isoThreadA.id });
const runB = abortRuntime.sendMessage('并发任务 B', { threadId: isoThreadB.id });

await bothStarted;
assert.equal(abortRuntime.getThreadStatus(isoThreadA.id), 'streaming', '中止前会话 A 应处于 streaming');
assert.equal(abortRuntime.getThreadStatus(isoThreadB.id), 'streaming', '中止前会话 B 应处于 streaming');

// 仅中止会话 A
abortRuntime.abort(isoThreadA.id);
assert.equal(abortSignals.get(isoThreadA.id)?.aborted, true, '会话 A 的 AbortSignal 应已触发');
assert.equal(abortSignals.get(isoThreadB.id)?.aborted, false, '会话 B 的 AbortSignal 不应受影响');
assert.equal(abortRuntime.getThreadStatus(isoThreadA.id), 'idle', '会话 A 中止后应立即回到 idle');
assert.equal(abortRuntime.getThreadStatus(isoThreadB.id), 'streaming', '会话 B 应继续保持 streaming');

await Promise.all([runA, runB]);

const isoPathA = abortRuntime.getThreadActivePath(isoThreadA.id);
const isoPathB = abortRuntime.getThreadActivePath(isoThreadB.id);
const textA = getMessageText(isoPathA[1].message);
const textB = getMessageText(isoPathB[1].message);

assert.equal(textA, `开始(${isoThreadA.id}):`, '会话 A 应保留中止前文本且忽略中止后事件');
assert.equal(
  isoPathA[1].message.parts.every((p) => p.type !== 'text' || p.state === 'done'),
  true,
  '会话 A 中止后流式文本部分应正确收口为 done',
);
assert.equal(textB, `开始(${isoThreadB.id}):完整结束`, '会话 B 应完整输出全部流式内容');
assert.equal(isoPathB[1].message.usage?.totalTokens, 17, '会话 B 应正常记录 finish usage');
assert.equal(abortRuntime.getThreadStatus(isoThreadB.id), 'idle', '会话 B 完成后应回到 idle');
console.log('✓ 多会话并发 Abort 隔离验证通过！');

// 7. 深层树状分支：根消息编辑分叉 + 3 个助手兄弟分支切换与 Markdown 导出一致性
console.log('\n7. 测试深层树状分支 (根分支编辑 + 3 助手分支 prev/next/index 切换与 Markdown 导出)...');
const branchStorage = createMemoryChatStorage();
let branchReplySeq = 0;
const branchTransport = {
  id: 'test-branch-export',
  name: 'Test Branch Export Transport',
  async run(req) {
    branchReplySeq += 1;
    const lastUserText = getMessageText(req.messages[req.messages.length - 1]);
    req.emit({ type: 'text-delta', delta: `回复#${branchReplySeq} for [${lastUserText}]` });
    req.emit({ type: 'finish' });
  },
};

const branchRuntime = createChatRuntime({
  storage: branchStorage,
  transport: branchTransport,
  defaultModel: 'test-model',
});
await branchRuntime.hydrate();
const branchThread = branchRuntime.currentThread.value;

// 第 1 个根用户消息 + 3 个兄弟助手分支
await branchRuntime.sendMessage('根问题 V1', { threadId: branchThread.id });
const firstAssistantId = branchRuntime.getThreadActivePath(branchThread.id)[1].node.id;
await branchRuntime.regenerateMessage(firstAssistantId, { threadId: branchThread.id });
const secondAssistantId = branchRuntime.getThreadActivePath(branchThread.id)[1].node.id;
await branchRuntime.regenerateMessage(secondAssistantId, { threadId: branchThread.id });

let bPath = branchRuntime.getThreadActivePath(branchThread.id);
assert.equal(bPath.length, 2);
assert.equal(bPath[1].branch.count, 3, '应存在 3 个兄弟助手分支');
assert.equal(bPath[1].branch.index, 2, '默认停留在第 3 个最新分支 (index=2)');
assert.ok(
  branchRuntime.exportThreadMarkdown(branchThread.id).includes('回复#3 for [根问题 V1]'),
  'Markdown 导出应包含当前激活的第 3 个助手分支',
);

// 使用 prev 切到第 2 个分支 (index=1)
assert.equal(await branchRuntime.switchBranch(bPath[1].node.id, 'prev', branchThread.id), true);
bPath = branchRuntime.getThreadActivePath(branchThread.id);
assert.equal(bPath[1].branch.index, 1);
assert.ok(branchRuntime.exportThreadMarkdown(branchThread.id).includes('回复#2 for [根问题 V1]'));
assert.ok(!branchRuntime.exportThreadMarkdown(branchThread.id).includes('回复#3 for [根问题 V1]'));

// 使用 index=0 切到第 1 个分支
assert.equal(await branchRuntime.switchBranch(bPath[1].node.id, 0, branchThread.id), true);
bPath = branchRuntime.getThreadActivePath(branchThread.id);
assert.equal(bPath[1].branch.index, 0);
assert.equal(bPath[1].branch.canPrev, false);
assert.equal(bPath[1].branch.canNext, true);
assert.ok(branchRuntime.exportThreadMarkdown(branchThread.id).includes('回复#1 for [根问题 V1]'));

// 越界切换应返回 false
assert.equal(await branchRuntime.switchBranch(bPath[1].node.id, 'prev', branchThread.id), false);
assert.equal(await branchRuntime.switchBranch(bPath[1].node.id, 99, branchThread.id), false);

// 使用 next 切回第 2 个分支
assert.equal(await branchRuntime.switchBranch(bPath[1].node.id, 'next', branchThread.id), true);
bPath = branchRuntime.getThreadActivePath(branchThread.id);
assert.equal(bPath[1].branch.index, 1);

// 编辑根用户消息 -> 创建第 2 个根分支
const rootUserNodeId = bPath[0].node.id;
await branchRuntime.editMessageAndBranch(rootUserNodeId, '根问题 V2', {
  threadId: branchThread.id,
});
assert.equal(branchThread.rootIds.length, 2, '编辑根用户消息应创建第 2 个根分支');
bPath = branchRuntime.getThreadActivePath(branchThread.id);
assert.equal(bPath[0].branch.count, 2);
assert.equal(bPath[0].branch.index, 1);
assert.equal(getMessageText(bPath[0].message), '根问题 V2');
assert.ok(branchRuntime.exportThreadMarkdown(branchThread.id).includes('根问题 V2'));
assert.ok(branchRuntime.exportThreadMarkdown(branchThread.id).includes('回复#4 for [根问题 V2]'));

// 切换回第 1 个根分支 -> 应恢复其之前选中的第 2 个助手分支 (回复#2)
assert.equal(await branchRuntime.switchBranch(bPath[0].node.id, 0, branchThread.id), true);
bPath = branchRuntime.getThreadActivePath(branchThread.id);
assert.equal(getMessageText(bPath[0].message), '根问题 V1');
assert.equal(bPath[1].branch.index, 1);
assert.ok(branchRuntime.exportThreadMarkdown(branchThread.id).includes('回复#2 for [根问题 V1]'));
console.log('✓ 深层树状分支切换与 Markdown 导出一致性验证通过！');

// 8. parseDocumentFile 纯文本 / Markdown 分页切片与字符统计校验
console.log('\n8. 测试 parseDocumentFile 纯文本/Markdown 分页切片与字符统计...');
const mdBody = `${'# 标题\n'}${'这是一段测试文档内容。'.repeat(650)}`; // > 6000 chars -> 3 pages (3000 + 3000 + remainder)
const mdFile = new File([`  \n${mdBody}\n  `], 'architecture.md', { type: 'text/markdown' });
const parsedMd = await parseDocumentFile(mdFile);
assert.equal(parsedMd.filename, 'architecture.md');
assert.equal(parsedMd.mediaType, 'text/markdown');
assert.equal(parsedMd.totalChars, mdBody.length, 'totalChars 应等于去首尾空白后的实际字符数');
assert.equal(parsedMd.totalPages, Math.ceil(mdBody.length / 3000), '应按 3000 字符分页切片');
assert.equal(parsedMd.pages.length, parsedMd.totalPages);
assert.equal(parsedMd.pages[0].pageNumber, 1);
assert.equal(parsedMd.pages[0].text.length, 3000);
assert.equal(parsedMd.pages[1].pageNumber, 2);
assert.equal(parsedMd.pages[1].text.length, 3000);
assert.equal(parsedMd.pages[2].pageNumber, 3);
assert.equal(parsedMd.pages[2].text.length, mdBody.length - 6000);
assert.equal(parsedMd.fullText, mdBody);

const emptyTxtFile = new File(['   '], 'empty.txt', { type: '' });
const parsedEmpty = await parseDocumentFile(emptyTxtFile);
assert.equal(parsedEmpty.mediaType, 'text/plain', '空 MIME 类型应回退为 text/plain');
assert.equal(parsedEmpty.totalPages, 1, '空文本文件应至少返回 1 个空页');
assert.equal(parsedEmpty.totalChars, 0);
assert.equal(parsedEmpty.pages[0].text, '');
console.log('✓ parseDocumentFile 分页切片与字符统计验证通过！');

console.log('\n🎉 ai-chat 模块全部自动化测试 100% 通过！');
