/**
 * features/ai-chat — Public Barrel Entrypoint
 *
 * Production-grade AI Chat module for Vue 3 + WXT combining:
 * - Vercel AI SDK style UIMessage (parts[]) protocol & pluggable Transport
 * - Streamdown anti-flicker Markdown healing + block-level memoization
 * - Smart ResizeObserver Stick-to-Bottom auto-scrolling
 * - assistant-ui style Headless Thread / Message / Composer primitives & Generative UI
 * - Multi-session concurrent background streaming, tree branching, and offline-first Dexie persistence
 */

// 1. Types & Protocol Helpers
export type {
  UIMessage,
  UIMessageRole,
  UIMessagePart,
  TextPart,
  ReasoningPart,
  ToolCallPart,
  ToolCallState,
  SourcePart,
  FilePart,
  ErrorPart,
  PromptTemplateItem,
  MessageUsage,
  ThreadNode,
  ThreadRecord,
  BranchInfo,
  ActivePathItem,
  ThreadRunStatus,
  ChatStreamEvent,
  ChatTransportRequest,
  ChatTransport,
  ChatStorageAdapter,
  ToolUIRenderProps,
  ToolUIRegistry,
} from './types';
export { getMessageText, getMessageReasoning } from './types';

// 2. Boundary Validation (Zod)
export {
  uiMessageSchema,
  uiMessagePartSchema,
  threadNodeSchema,
  threadRecordSchema,
  parseThreadRecord,
} from './schema';

// 3. Tree Branching Primitives
export {
  createId,
  createEmptyThread,
  appendNode,
  getActivePath,
  getAncestorMessages,
  getSiblingIds,
  switchBranch,
  getActiveTailNodeId,
} from './tree';

// 4. Storage Adapters, Pluggable Transports, Real Tools & Error Diagnostics
export { createDexieChatStorage, createMemoryChatStorage } from './storage';
export {
  uiMessagesToApiMessages,
  uiMessagesToModelMessages,
  createExtensionAiTransport,
  type ExtensionAiTransportOptions,
} from './transport';
export { createExtensionTools } from './tools';
export { diagnoseChatError, type DiagnosedChatError } from './errors';

// 5. Multi-Session Concurrent Runtime
export { createChatRuntime, type ChatRuntime, type CreateChatRuntimeOptions } from './runtime';

// 6. Streamdown (remend) & Stick-to-Bottom (vue-stick-to-bottom) & Official @ai-sdk/vue
export { healStreamingMarkdown, splitMarkdownBlocks, remend } from './streamdown';
export {
  StickToBottom,
  useStickToBottom,
  useStickToBottomContext,
  type StickToBottomContext,
  type StickToBottomOptions,
  type UseStickToBottomReturn,
} from './composables/useStickToBottom';
export { useChat, useCompletion, useObject } from '@ai-sdk/vue';
export {
  provideThreadContext,
  useThreadContext,
  type ThreadContextValue,
} from './composables/useChatRuntime';

// 7. Headless / Composable UI Primitives & Generative UI
export { default as StreamingMarkdown } from './components/StreamingMarkdown.vue';
export { default as ThreadRoot } from './components/ThreadRoot.vue';
export { default as ThreadViewport } from './components/ThreadViewport.vue';
export { default as ThreadScrollToBottom } from './components/ThreadScrollToBottom.vue';
export { default as ThreadMessages } from './components/ThreadMessages.vue';
export { default as MessageRoot } from './components/MessageRoot.vue';
export { default as MessageParts } from './components/MessageParts.vue';
export { default as MessageBranchPicker } from './components/MessageBranchPicker.vue';
export { default as MessageReasoning } from './components/MessageReasoning.vue';
export { default as ComposerRoot } from './components/ComposerRoot.vue';
export { default as DefaultToolCard } from './components/tools/DefaultToolCard.vue';
export { default as KnowledgeSearchToolCard } from './components/tools/KnowledgeSearchToolCard.vue';
export { default as PageExtractToolCard } from './components/tools/PageExtractToolCard.vue';
export { parseDocumentFile, type ParsedDocument, type ParsedDocumentPage } from './pdf';
export { default as SaveMemoToolCard } from './components/tools/SaveMemoToolCard.vue';
export { default as WritingPanel } from './components/WritingPanel.vue';
export { default as TranslatePanel } from './components/TranslatePanel.vue';
export { default as ModelArenaPanel } from './components/ModelArenaPanel.vue';
export { default as ChatPdfPanel } from './components/ChatPdfPanel.vue';
export { default as ImageGenPanel } from './components/ImageGenPanel.vue';
export { default as BotsPanel } from './components/BotsPanel.vue';
