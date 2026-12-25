import { z } from 'zod';
import type { ThreadRecord } from './types';

export const textPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  state: z.enum(['streaming', 'done']).optional(),
});

export const reasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
  state: z.enum(['streaming', 'done']).optional(),
  startedAt: z.number().optional(),
  durationMs: z.number().optional(),
});

export const toolCallPartSchema = z.object({
  type: z.literal('tool-call'),
  toolCallId: z.string(),
  toolName: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
  state: z.enum(['input-streaming', 'input-available', 'output-available', 'output-error']),
  result: z.unknown().optional(),
  errorText: z.string().optional(),
});

export const sourcePartSchema = z.object({
  type: z.literal('source'),
  id: z.string(),
  title: z.string(),
  url: z.string().optional(),
  snippet: z.string().optional(),
});

export const filePartSchema = z.object({
  type: z.literal('file'),
  filename: z.string(),
  mediaType: z.string(),
  size: z.number().optional(),
  dataUrl: z.string().optional(),
  textContent: z.string().optional(),
});

export const errorPartSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  code: z.string().optional(),
  retryable: z.boolean().optional(),
  action: z.enum(['retry', 'open-settings']).optional(),
});

export const uiMessagePartSchema = z.discriminatedUnion('type', [
  textPartSchema,
  reasoningPartSchema,
  toolCallPartSchema,
  sourcePartSchema,
  filePartSchema,
  errorPartSchema,
]);

export const messageUsageSchema = z.object({
  promptTokens: z.number(),
  completionTokens: z.number(),
  totalTokens: z.number(),
});

export const uiMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['system', 'user', 'assistant']),
  parts: z.array(uiMessagePartSchema),
  createdAt: z.number(),
  updatedAt: z.number().optional(),
  model: z.string().optional(),
  usage: messageUsageSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const threadNodeSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  message: uiMessageSchema,
  childIds: z.array(z.string()),
  activeChildIndex: z.number().int().min(0),
});

export const threadRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  model: z.string().optional(),
  systemPrompt: z.string().optional(),
  rootIds: z.array(z.string()),
  activeRootIndex: z.number().int().min(0),
  nodes: z.record(z.string(), threadNodeSchema),
});

/**
 * Parse and sanitize an untrusted ThreadRecord at storage/import boundaries.
 * Returns null instead of throwing if corrupted.
 */
export function parseThreadRecord(raw: unknown): ThreadRecord | null {
  const result = threadRecordSchema.safeParse(raw);
  if (!result.success) {
    return null;
  }
  return result.data as ThreadRecord;
}
