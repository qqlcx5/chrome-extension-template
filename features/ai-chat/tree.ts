import type { ActivePathItem, BranchInfo, ThreadNode, ThreadRecord, UIMessage } from './types';

let idCounter = 0;

export function createId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createEmptyThread(options?: {
  id?: string;
  title?: string;
  model?: string;
  systemPrompt?: string;
  welcomeMessage?: string;
}): ThreadRecord {
  const now = Date.now();
  const thread: ThreadRecord = {
    id: options?.id ?? createId('thread'),
    title: options?.title ?? '新对话',
    createdAt: now,
    updatedAt: now,
    model: options?.model,
    systemPrompt: options?.systemPrompt,
    rootIds: [],
    activeRootIndex: 0,
    nodes: {},
  };

  if (options?.welcomeMessage) {
    appendNode(thread, null, {
      id: createId('msg'),
      role: 'assistant',
      parts: [{ type: 'text', text: options.welcomeMessage, state: 'done' }],
      createdAt: now,
      model: options.model,
    });
  }

  return thread;
}

/**
 * Append a new message node under parentId (or as a new root when parentId is null)
 * and automatically switch the active branch pointer to the newly added node.
 */
export function appendNode(
  thread: ThreadRecord,
  parentId: string | null,
  message: UIMessage,
): ThreadNode {
  const nodeId = message.id || createId('node');
  const node: ThreadNode = {
    id: nodeId,
    parentId,
    message: { ...message, id: nodeId },
    childIds: [],
    activeChildIndex: 0,
  };

  thread.nodes[nodeId] = node;

  if (parentId === null) {
    thread.rootIds.push(nodeId);
    thread.activeRootIndex = thread.rootIds.length - 1;
  } else {
    const parent = thread.nodes[parentId];
    if (!parent) {
      // Fallback: attach as root if parent is missing
      node.parentId = null;
      thread.rootIds.push(nodeId);
      thread.activeRootIndex = thread.rootIds.length - 1;
    } else {
      parent.childIds.push(nodeId);
      parent.activeChildIndex = parent.childIds.length - 1;
    }
  }

  thread.updatedAt = Date.now();
  return node;
}

/**
 * Resolve the currently active linear path from root to leaf,
 * along with sibling branch metadata (< 1 / 2 >) for each node.
 */
export function getActivePath(thread: ThreadRecord): ActivePathItem[] {
  const path: ActivePathItem[] = [];
  if (thread.rootIds.length === 0) return path;

  const safeRootIdx = clampIndex(thread.activeRootIndex, thread.rootIds.length);
  let currentId: string | undefined = thread.rootIds[safeRootIdx];
  const visited = new Set<string>();

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const node: ThreadNode | undefined = thread.nodes[currentId];
    if (!node) break;

    const siblings = getSiblingIds(thread, node.id);
    const index = Math.max(0, siblings.indexOf(node.id));
    const branch: BranchInfo = {
      nodeId: node.id,
      index,
      count: siblings.length,
      canPrev: index > 0,
      canNext: index < siblings.length - 1,
    };

    path.push({
      node,
      message: node.message,
      branch,
    });

    if (node.childIds.length === 0) break;
    const safeChildIdx = clampIndex(node.activeChildIndex, node.childIds.length);
    currentId = node.childIds[safeChildIdx];
  }

  return path;
}

/**
 * Get the ancestor chain (inclusive) leading up to a given nodeId.
 * Useful when constructing LLM context for a specific branch point.
 */
export function getAncestorMessages(thread: ThreadRecord, nodeId: string | null): UIMessage[] {
  if (!nodeId) return [];
  const result: UIMessage[] = [];
  const visited = new Set<string>();
  let curr: string | null = nodeId;

  while (curr && !visited.has(curr)) {
    visited.add(curr);
    const node: ThreadNode | undefined = thread.nodes[curr];
    if (!node) break;
    result.push(node.message);
    curr = node.parentId;
  }

  return result.reverse();
}

/**
 * Get sibling IDs for a given node (either parent's childIds or thread.rootIds).
 */
export function getSiblingIds(thread: ThreadRecord, nodeId: string): string[] {
  const node = thread.nodes[nodeId];
  if (!node) return [];
  if (node.parentId === null) {
    return thread.rootIds;
  }
  const parent = thread.nodes[node.parentId];
  return parent ? parent.childIds : [nodeId];
}

/**
 * Switch the active sibling branch at the level of `nodeId` by a relative offset (-1 or +1)
 * or to an absolute index.
 */
export function switchBranch(
  thread: ThreadRecord,
  nodeId: string,
  target: 'prev' | 'next' | number,
): boolean {
  const node = thread.nodes[nodeId];
  if (!node) return false;

  const siblings = getSiblingIds(thread, nodeId);
  if (siblings.length <= 1) return false;

  const currentIdx = siblings.indexOf(nodeId);
  if (currentIdx === -1) return false;

  const nextIdx =
    target === 'prev'
      ? currentIdx - 1
      : target === 'next'
        ? currentIdx + 1
        : target;

  if (nextIdx < 0 || nextIdx >= siblings.length || nextIdx === currentIdx) {
    return false;
  }

  if (node.parentId === null) {
    thread.activeRootIndex = nextIdx;
  } else {
    const parent = thread.nodes[node.parentId];
    if (!parent) return false;
    parent.activeChildIndex = nextIdx;
  }

  thread.updatedAt = Date.now();
  return true;
}

/**
 * Get the tail (leaf) nodeId of the currently active path, or null if empty.
 */
export function getActiveTailNodeId(thread: ThreadRecord): string | null {
  const path = getActivePath(thread);
  const tail = path[path.length - 1];
  return tail ? tail.node.id : null;
}

function clampIndex(idx: number, length: number): number {
  if (length <= 0) return 0;
  if (idx < 0) return 0;
  if (idx >= length) return length - 1;
  return idx;
}
