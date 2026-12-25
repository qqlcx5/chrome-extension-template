import type { Component } from 'vue';

// ============================================================================
// 1. Structured UIMessage Protocol (Vercel AI SDK parts[] inspired)
// ============================================================================

export type UIMessageRole = 'system' | 'user' | 'assistant';

export interface TextPart {
  type: 'text';
  text: string;
  state?: 'streaming' | 'done';
}

export interface ReasoningPart {
  type: 'reasoning';
  text: string;
  state?: 'streaming' | 'done';
  startedAt?: number;
  durationMs?: number;
}

export type ToolCallState =
  | 'input-streaming'
  | 'input-available'
  | 'output-available'
  | 'output-error';

export interface ToolCallPart {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  state: ToolCallState;
  result?: unknown;
  errorText?: string;
}

export interface SourcePart {
  type: 'source';
  id: string;
  title: string;
  url?: string;
  snippet?: string;
}

export interface FilePart {
  type: 'file';
  filename: string;
  mediaType: string;
  size?: number;
  /** Base64 data URL for vision/image models */
  dataUrl?: string;
  /** Extracted UTF-8 text content for document/code attachments */
  textContent?: string;
}

export interface ErrorPart {
  type: 'error';
  message: string;
  code?: string;
  retryable?: boolean;
  action?: 'retry' | 'open-settings';
}

export type UIMessagePart =
  | TextPart
  | ReasoningPart
  | ToolCallPart
  | SourcePart
  | FilePart
  | ErrorPart;

export interface PromptTemplateItem {
  id: string;
  title: string;
  description?: string;
  prompt: string;
  category?: string;
}

export interface MessageUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface UIMessage {
  id: string;
  role: UIMessageRole;
  parts: UIMessagePart[];
  createdAt: number;
  updatedAt?: number;
  model?: string;
  usage?: MessageUsage;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// 2. Tree-Structured Conversation & Branching (assistant-ui inspired)
// ============================================================================

export interface ThreadNode {
  id: string;
  parentId: string | null;
  message: UIMessage;
  childIds: string[];
  /** Index into childIds indicating the currently active branch */
  activeChildIndex: number;
}

export interface ThreadRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model?: string;
  systemPrompt?: string;
  /** Root-level node IDs (multiple roots allowed when editing the first user turn) */
  rootIds: string[];
  activeRootIndex: number;
  /** Flat node map keyed by nodeId for O(1) lookup and JSON/IndexedDB serialization */
  nodes: Record<string, ThreadNode>;
}

export interface BranchInfo {
  nodeId: string;
  index: number; // 0-based
  count: number;
  canPrev: boolean;
  canNext: boolean;
}

export interface ActivePathItem {
  node: ThreadNode;
  message: UIMessage;
  branch: BranchInfo;
}

// ============================================================================
// 3. Pluggable Transport & Stream Chunk Protocol
// ============================================================================

export type ThreadRunStatus = 'idle' | 'submitted' | 'streaming' | 'error';

export type ChatStreamEvent =
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | {
      type: 'tool-call-start';
      toolCallId: string;
      toolName: string;
      args?: Record<string, unknown>;
    }
  | {
      type: 'tool-call-result';
      toolCallId: string;
      result: unknown;
    }
  | {
      type: 'tool-call-error';
      toolCallId: string;
      errorText: string;
    }
  | {
      type: 'source';
      source: Omit<SourcePart, 'type'>;
    }
  | {
      type: 'finish';
      usage?: MessageUsage;
    }
  | {
      type: 'error';
      message: string;
      code?: string;
      retryable?: boolean;
      action?: 'retry' | 'open-settings';
    };

export interface ChatTransportRequest {
  threadId: string;
  messages: UIMessage[];
  model?: string;
  systemPrompt?: string;
  feature?: 'chatStudio' | 'sidepanel' | 'selection' | 'summary';
  enableTools?: boolean;
  signal: AbortSignal;
  emit: (event: ChatStreamEvent) => void;
}

export interface ChatTransport {
  id: string;
  name: string;
  run: (request: ChatTransportRequest) => Promise<void>;
}

// ============================================================================
// 4. Storage Port (Offline-First Persistence)
// ============================================================================

export interface ChatStorageAdapter {
  loadThreads: () => Promise<ThreadRecord[]>;
  saveThread: (thread: ThreadRecord) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  clearAll: () => Promise<void>;
}

// ============================================================================
// 5. Generative UI Tool Registry
// ============================================================================

export interface ToolUIRenderProps {
  part: ToolCallPart;
  message: UIMessage;
  threadId: string;
}

export type ToolUIRegistry = Record<string, Component>;

// ============================================================================
// 6. Helper Utilities
// ============================================================================

/** Extract concatenated plain text from a UIMessage's text parts */
export function getMessageText(message: UIMessage): string {
  return message.parts
    .filter((p): p is TextPart => p.type === 'text')
    .map((p) => p.text)
    .join('');
}

/** Extract concatenated reasoning text from a UIMessage's reasoning parts */
export function getMessageReasoning(message: UIMessage): string {
  return message.parts
    .filter((p): p is ReasoningPart => p.type === 'reasoning')
    .map((p) => p.text)
    .join('');
}
