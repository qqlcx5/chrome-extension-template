import { inject, provide, type InjectionKey } from 'vue';
import type { ChatRuntime } from '../runtime';
import type { UseStickToBottomReturn } from './useStickToBottom';
import type { ToolUIRegistry } from '../types';

export interface ThreadContextValue {
  runtime: ChatRuntime;
  stickToBottom: UseStickToBottomReturn;
  toolRegistry: ToolUIRegistry;
}

export const THREAD_CONTEXT_KEY: InjectionKey<ThreadContextValue> = Symbol('ai-chat:thread-context');

export function provideThreadContext(ctx: ThreadContextValue): void {
  provide(THREAD_CONTEXT_KEY, ctx);
}

export function useThreadContext(): ThreadContextValue {
  const ctx = inject(THREAD_CONTEXT_KEY);
  if (!ctx) {
    throw new Error('[ai-chat] useThreadContext() must be called inside <ThreadRoot>.');
  }
  return ctx;
}
