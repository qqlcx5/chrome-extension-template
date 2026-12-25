import { computed, reactive, ref, type ComputedRef, type Ref } from 'vue';
import { createDexieChatStorage } from './storage';
import { createExtensionAiTransport } from './transport';
import {
  appendNode,
  createEmptyThread,
  createId,
  getActivePath,
  getActiveTailNodeId,
  getAncestorMessages,
  switchBranch as switchTreeBranch,
} from './tree';
import {
  getMessageText,
  type ActivePathItem,
  type ChatStorageAdapter,
  type ChatStreamEvent,
  type ChatTransport,
  type FilePart,
  type ReasoningPart,
  type TextPart,
  type ThreadRecord,
  type ThreadRunStatus,
  type ToolCallPart,
  type UIMessage,
  type UIMessagePart,
} from './types';

export interface CreateChatRuntimeOptions {
  transport?: ChatTransport;
  storage?: ChatStorageAdapter;
  defaultModel?: string;
  defaultSystemPrompt?: string;
  defaultWelcomeMessage?: string;
  feature?: 'chatStudio' | 'sidepanel' | 'selection' | 'summary';
}

interface ActiveRun {
  controller: AbortController;
  assistantNodeId: string;
}

export interface ChatRuntime {
  /** Reactive list of all threads, sorted by updatedAt desc */
  threads: Ref<ThreadRecord[]>;
  /** Currently focused thread ID */
  currentThreadId: Ref<string>;
  /** Currently focused thread record */
  currentThread: ComputedRef<ThreadRecord>;
  /** Active linear message path (with branch metadata) for currentThread */
  activePath: ComputedRef<ActivePathItem[]>;
  /** Per-thread run status map (enables concurrent background streaming across threads) */
  threadStatuses: Record<string, ThreadRunStatus>;
  /** Status of the currently focused thread */
  status: ComputedRef<ThreadRunStatus>;
  /** Whether the currently focused thread is submitting or streaming */
  isRunning: ComputedRef<boolean>;
  /** Whether initial offline storage hydration has finished */
  isHydrated: Ref<boolean>;
  /** Active transport (swappable at runtime, e.g. real SSE vs Demo transport) */
  transport: Ref<ChatTransport>;

  // Lifecycle & Persistence
  hydrate: () => Promise<void>;
  setTransport: (nextTransport: ChatTransport) => void;

  // Thread CRUD
  createThread: (options?: {
    title?: string;
    model?: string;
    systemPrompt?: string;
    welcomeMessage?: string;
  }) => Promise<ThreadRecord>;
  selectThread: (threadId: string) => void;
  deleteThread: (threadId: string) => Promise<boolean>;
  clearThread: (threadId?: string) => Promise<void>;
  updateThreadMeta: (
    threadId: string,
    patch: Partial<Pick<ThreadRecord, 'title' | 'model' | 'systemPrompt'>>,
  ) => Promise<void>;

  // Messaging, Concurrent Streaming & Tree Branching
  sendMessage: (
    text: string,
    options?: {
      threadId?: string;
      model?: string;
      systemPrompt?: string;
      enableTools?: boolean;
      attachments?: FilePart[];
    },
  ) => Promise<void>;
  editMessageAndBranch: (
    nodeId: string,
    newText: string,
    options?: { threadId?: string; model?: string; systemPrompt?: string; enableTools?: boolean },
  ) => Promise<void>;
  regenerateMessage: (
    assistantNodeId: string,
    options?: { threadId?: string; model?: string; systemPrompt?: string; enableTools?: boolean },
  ) => Promise<void>;
  switchBranch: (
    nodeId: string,
    target: 'prev' | 'next' | number,
    threadId?: string,
  ) => Promise<boolean>;
  abort: (threadId?: string) => void;
  abortAll: () => void;

  // Inspection & Export
  getThreadStatus: (threadId: string) => ThreadRunStatus;
  getThreadActivePath: (threadId: string) => ActivePathItem[];
  exportThreadMarkdown: (threadId?: string) => string;
}

export function createChatRuntime(options: CreateChatRuntimeOptions = {}): ChatRuntime {
  const storage = options.storage ?? createDexieChatStorage();
  const transport = ref<ChatTransport>(options.transport ?? createExtensionAiTransport());
  const defaultFeature = options.feature ?? 'chatStudio';

  const initialThread = createEmptyThread({
    id: 'default',
    title: '新对话',
    model: options.defaultModel,
    systemPrompt: options.defaultSystemPrompt,
    welcomeMessage: options.defaultWelcomeMessage,
  });

  const threads = ref<ThreadRecord[]>([initialThread]);
  const currentThreadId = ref<string>(initialThread.id);
  const isHydrated = ref(false);
  const threadStatuses = reactive<Record<string, ThreadRunStatus>>({});
  const activeRuns = new Map<string, ActiveRun>();

  // Debounced per-thread persistence timers to avoid hammering IndexedDB on every token
  const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function schedulePersist(thread: ThreadRecord, immediate = false): void {
    const existing = persistTimers.get(thread.id);
    if (existing) {
      clearTimeout(existing);
      persistTimers.delete(thread.id);
    }

    if (immediate) {
      void storage.saveThread(thread);
      return;
    }

    const timer = setTimeout(() => {
      persistTimers.delete(thread.id);
      void storage.saveThread(thread);
    }, 350);
    persistTimers.set(thread.id, timer);
  }

  function findThread(threadId?: string): ThreadRecord | undefined {
    const id = threadId ?? currentThreadId.value;
    return threads.value.find((t) => t.id === id);
  }

  function getThreadStatus(threadId: string): ThreadRunStatus {
    return threadStatuses[threadId] ?? 'idle';
  }

  const currentThread = computed<ThreadRecord>(() => {
    return findThread(currentThreadId.value) ?? threads.value[0] ?? initialThread;
  });

  const activePath = computed<ActivePathItem[]>(() => {
    return getActivePath(currentThread.value);
  });

  const status = computed<ThreadRunStatus>(() => {
    return getThreadStatus(currentThread.value.id);
  });

  const isRunning = computed<boolean>(() => {
    const s = status.value;
    return s === 'submitted' || s === 'streaming';
  });

  async function hydrate(): Promise<void> {
    if (isHydrated.value) return;
    const loaded = await storage.loadThreads();
    const firstLoaded = loaded[0];
    if (firstLoaded) {
      threads.value = loaded;
      currentThreadId.value = firstLoaded.id;
    } else if (threads.value[0]) {
      await storage.saveThread(threads.value[0]);
    }
    isHydrated.value = true;
  }

  function setTransport(nextTransport: ChatTransport): void {
    transport.value = nextTransport;
  }

  async function createThread(createOpts?: {
    title?: string;
    model?: string;
    systemPrompt?: string;
    welcomeMessage?: string;
  }): Promise<ThreadRecord> {
    const next = createEmptyThread({
      title: createOpts?.title ?? `新对话 ${threads.value.length + 1}`,
      model: createOpts?.model ?? options.defaultModel,
      systemPrompt: createOpts?.systemPrompt ?? options.defaultSystemPrompt,
      welcomeMessage: createOpts?.welcomeMessage ?? options.defaultWelcomeMessage,
    });
    threads.value.unshift(next);
    currentThreadId.value = next.id;
    await storage.saveThread(next);
    return next;
  }

  function selectThread(threadId: string): void {
    if (threads.value.some((t) => t.id === threadId)) {
      currentThreadId.value = threadId;
    }
  }

  async function deleteThread(threadId: string): Promise<boolean> {
    if (threads.value.length <= 1) {
      return false;
    }
    abort(threadId);
    threads.value = threads.value.filter((t) => t.id !== threadId);
    delete threadStatuses[threadId];
    if (currentThreadId.value === threadId && threads.value[0]) {
      currentThreadId.value = threads.value[0].id;
    }
    await storage.deleteThread(threadId);
    return true;
  }

  async function clearThread(threadId?: string): Promise<void> {
    const thread = findThread(threadId);
    if (!thread) return;
    abort(thread.id);
    thread.rootIds = [];
    thread.activeRootIndex = 0;
    thread.nodes = {};
    thread.updatedAt = Date.now();
    threadStatuses[thread.id] = 'idle';
    await storage.saveThread(thread);
  }

  async function updateThreadMeta(
    threadId: string,
    patch: Partial<Pick<ThreadRecord, 'title' | 'model' | 'systemPrompt'>>,
  ): Promise<void> {
    const thread = findThread(threadId);
    if (!thread) return;
    if (patch.title !== undefined) thread.title = patch.title;
    if (patch.model !== undefined) thread.model = patch.model;
    if (patch.systemPrompt !== undefined) thread.systemPrompt = patch.systemPrompt;
    thread.updatedAt = Date.now();
    await storage.saveThread(thread);
  }

  function applyStreamEvent(
    thread: ThreadRecord,
    assistantMsg: UIMessage,
    event: ChatStreamEvent,
  ): void {
    const parts = assistantMsg.parts;

    switch (event.type) {
      case 'reasoning-delta': {
        threadStatuses[thread.id] = 'streaming';
        const last = parts[parts.length - 1];
        if (last && last.type === 'reasoning' && last.state !== 'done') {
          last.text += event.delta;
          if (last.startedAt) {
            last.durationMs = Date.now() - last.startedAt;
          }
        } else {
          const nextPart: ReasoningPart = {
            type: 'reasoning',
            text: event.delta,
            state: 'streaming',
            startedAt: Date.now(),
            durationMs: 0,
          };
          parts.push(nextPart);
        }
        break;
      }

      case 'text-delta': {
        threadStatuses[thread.id] = 'streaming';
        // Close any open reasoning part once main text starts streaming
        for (const p of parts) {
          if (p.type === 'reasoning' && p.state === 'streaming') {
            p.state = 'done';
            if (p.startedAt) p.durationMs = Date.now() - p.startedAt;
          }
        }
        const last = parts[parts.length - 1];
        if (last && last.type === 'text') {
          last.text += event.delta;
          last.state = 'streaming';
        } else {
          const nextPart: TextPart = {
            type: 'text',
            text: event.delta,
            state: 'streaming',
          };
          parts.push(nextPart);
        }
        break;
      }

      case 'tool-call-start': {
        threadStatuses[thread.id] = 'streaming';
        for (const p of parts) {
          if (p.type === 'reasoning' && p.state === 'streaming') {
            p.state = 'done';
            if (p.startedAt) p.durationMs = Date.now() - p.startedAt;
          }
        }
        const existing = parts.find(
          (p): p is ToolCallPart => p.type === 'tool-call' && p.toolCallId === event.toolCallId,
        );
        if (existing) {
          existing.args = event.args ?? existing.args;
          existing.state = 'input-available';
        } else {
          parts.push({
            type: 'tool-call',
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            args: event.args ?? {},
            state: 'input-available',
          });
        }
        break;
      }

      case 'tool-call-result': {
        const target = parts.find(
          (p): p is ToolCallPart => p.type === 'tool-call' && p.toolCallId === event.toolCallId,
        );
        if (target) {
          target.result = event.result;
          target.state = 'output-available';
        }
        break;
      }

      case 'tool-call-error': {
        const target = parts.find(
          (p): p is ToolCallPart => p.type === 'tool-call' && p.toolCallId === event.toolCallId,
        );
        if (target) {
          target.errorText = event.errorText;
          target.state = 'output-error';
        }
        break;
      }

      case 'source': {
        parts.push({
          type: 'source',
          ...event.source,
        });
        break;
      }

      case 'finish': {
        finalizeStreamingParts(assistantMsg);
        if (event.usage) {
          assistantMsg.usage = event.usage;
        }
        assistantMsg.updatedAt = Date.now();
        threadStatuses[thread.id] = 'idle';
        break;
      }

      case 'error': {
        finalizeStreamingParts(assistantMsg);
        parts.push({
          type: 'error',
          message: event.message,
          code: event.code,
          retryable: event.retryable ?? true,
          action: event.action,
        });
        assistantMsg.updatedAt = Date.now();
        threadStatuses[thread.id] = 'error';
        break;
      }
    }

    thread.updatedAt = Date.now();
    schedulePersist(thread);
  }

  function finalizeStreamingParts(message: UIMessage): void {
    for (const part of message.parts) {
      if (part.type === 'text' && part.state === 'streaming') {
        part.state = 'done';
      } else if (part.type === 'reasoning' && part.state === 'streaming') {
        part.state = 'done';
        if (part.startedAt) {
          part.durationMs = Date.now() - part.startedAt;
        }
      }
    }
  }

  async function runAssistantCompletion(
    thread: ThreadRecord,
    parentNodeId: string | null,
    runOptions?: { model?: string; systemPrompt?: string; enableTools?: boolean },
  ): Promise<void> {
    // Abort any existing run on THIS thread only (other threads continue concurrently)
    abort(thread.id);

    const model = runOptions?.model ?? thread.model ?? options.defaultModel;
    const systemPrompt =
      runOptions?.systemPrompt ?? thread.systemPrompt ?? options.defaultSystemPrompt;

    const contextMessages = getAncestorMessages(thread, parentNodeId);

    const assistantNode = appendNode(thread, parentNodeId, {
      id: createId('asst'),
      role: 'assistant',
      parts: [],
      createdAt: Date.now(),
      model,
    });

    const controller = new AbortController();
    activeRuns.set(thread.id, {
      controller,
      assistantNodeId: assistantNode.id,
    });
    threadStatuses[thread.id] = 'submitted';
    schedulePersist(thread, true);

    try {
      await transport.value.run({
        threadId: thread.id,
        messages: contextMessages,
        model,
        systemPrompt,
        feature: defaultFeature,
        enableTools: runOptions?.enableTools,
        signal: controller.signal,
        emit: (event) => {
          // Ignore late events if this run was replaced or aborted
          const currentRun = activeRuns.get(thread.id);
          if (!currentRun || currentRun.controller !== controller) return;
          applyStreamEvent(thread, assistantNode.message, event);
        },
      });
    } finally {
      const currentRun = activeRuns.get(thread.id);
      if (currentRun && currentRun.controller === controller) {
        activeRuns.delete(thread.id);
        finalizeStreamingParts(assistantNode.message);
        if (threadStatuses[thread.id] !== 'error') {
          threadStatuses[thread.id] = 'idle';
        }
        schedulePersist(thread, true);
      }
    }
  }

  async function sendMessage(
    rawText: string,
    sendOptions?: {
      threadId?: string;
      model?: string;
      systemPrompt?: string;
      enableTools?: boolean;
      attachments?: FilePart[];
    },
  ): Promise<void> {
    const text = rawText.trim();
    const attachments = sendOptions?.attachments ?? [];
    if (!text && attachments.length === 0) return;

    const thread = findThread(sendOptions?.threadId);
    if (!thread) return;

    // Auto-title thread on the first user turn
    const hasUserTurn = Object.values(thread.nodes).some((n) => n.message.role === 'user');
    if (!hasUserTurn) {
      const titleSource = text || attachments[0]?.filename || '新对话';
      thread.title = titleSource.slice(0, 20) + (titleSource.length > 20 ? '...' : '');
    }

    const parts: UIMessagePart[] = [...attachments];
    if (text) {
      parts.push({ type: 'text', text, state: 'done' });
    }

    const tailId = getActiveTailNodeId(thread);
    const userNode = appendNode(thread, tailId, {
      id: createId('usr'),
      role: 'user',
      parts,
      createdAt: Date.now(),
    });

    // Move active thread to top of list
    const idx = threads.value.findIndex((t) => t.id === thread.id);
    if (idx > 0) {
      const [moved] = threads.value.splice(idx, 1);
      if (moved) {
        threads.value.unshift(moved);
      }
    }

    await runAssistantCompletion(thread, userNode.id, {
      model: sendOptions?.model,
      systemPrompt: sendOptions?.systemPrompt,
      enableTools: sendOptions?.enableTools,
    });
  }

  /**
   * Edit an existing user message by forking a sibling branch under its parent,
   * preserving the original branch intact, and generating a new assistant reply.
   */
  async function editMessageAndBranch(
    nodeId: string,
    rawNewText: string,
    editOptions?: { threadId?: string; model?: string; systemPrompt?: string; enableTools?: boolean },
  ): Promise<void> {
    const text = rawNewText.trim();
    if (!text) return;

    const thread = findThread(editOptions?.threadId);
    if (!thread) return;
    const targetNode = thread.nodes[nodeId];
    if (!targetNode || targetNode.message.role !== 'user') return;

    const forkedUserNode = appendNode(thread, targetNode.parentId, {
      id: createId('usr'),
      role: 'user',
      parts: [{ type: 'text', text, state: 'done' }],
      createdAt: Date.now(),
    });

    await runAssistantCompletion(thread, forkedUserNode.id, {
      model: editOptions?.model,
      systemPrompt: editOptions?.systemPrompt,
      enableTools: editOptions?.enableTools,
    });
  }

  /**
   * Regenerate an assistant message by forking a new sibling branch under its parent user node.
   */
  async function regenerateMessage(
    assistantNodeId: string,
    regenOptions?: { threadId?: string; model?: string; systemPrompt?: string; enableTools?: boolean },
  ): Promise<void> {
    const thread = findThread(regenOptions?.threadId);
    if (!thread) return;
    const targetNode = thread.nodes[assistantNodeId];
    if (!targetNode || targetNode.message.role !== 'assistant') return;

    await runAssistantCompletion(thread, targetNode.parentId, {
      model: regenOptions?.model,
      systemPrompt: regenOptions?.systemPrompt,
      enableTools: regenOptions?.enableTools,
    });
  }

  async function switchBranch(
    nodeId: string,
    target: 'prev' | 'next' | number,
    threadId?: string,
  ): Promise<boolean> {
    const thread = findThread(threadId);
    if (!thread) return false;
    const changed = switchTreeBranch(thread, nodeId, target);
    if (changed) {
      schedulePersist(thread, true);
    }
    return changed;
  }

  function abort(threadId?: string): void {
    const id = threadId ?? currentThreadId.value;
    const run = activeRuns.get(id);
    if (run) {
      activeRuns.delete(id);
      run.controller.abort();
      const thread = findThread(id);
      const node = thread?.nodes[run.assistantNodeId];
      if (node) {
        finalizeStreamingParts(node.message);
      }
      if (thread) {
        schedulePersist(thread, true);
      }
    }
    if (threadStatuses[id] === 'submitted' || threadStatuses[id] === 'streaming') {
      threadStatuses[id] = 'idle';
    }
  }

  function abortAll(): void {
    for (const threadId of Array.from(activeRuns.keys())) {
      abort(threadId);
    }
  }

  function getThreadActivePath(threadId: string): ActivePathItem[] {
    const thread = findThread(threadId);
    return thread ? getActivePath(thread) : [];
  }

  function exportThreadMarkdown(threadId?: string): string {
    const thread = findThread(threadId);
    if (!thread) return '';
    const path = getActivePath(thread);
    const sections = path.map(({ message }) => {
      const roleTitle = message.role === 'user' ? '👤 提问' : '🤖 AI 回复';
      const timeStr = new Date(message.createdAt).toLocaleString();
      const body = getMessageText(message);
      return `### ${roleTitle} (${timeStr})\n\n${body}`;
    });
    return `# ${thread.title}\n\n${sections.join('\n\n---\n\n')}`;
  }

  return {
    threads,
    currentThreadId,
    currentThread,
    activePath,
    threadStatuses,
    status,
    isRunning,
    isHydrated,
    transport,
    hydrate,
    setTransport,
    createThread,
    selectThread,
    deleteThread,
    clearThread,
    updateThreadMeta,
    sendMessage,
    editMessageAndBranch,
    regenerateMessage,
    switchBranch,
    abort,
    abortAll,
    getThreadStatus,
    getThreadActivePath,
    exportThreadMarkdown,
  };
}
