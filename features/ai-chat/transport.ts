import type { ModelMessage, ToolSet } from 'ai';
import type { ChatMessage } from '@/services/ai';
import { diagnoseChatError } from './errors';
import {
  getMessageText,
  type ChatTransport,
  type ChatTransportRequest,
  type FilePart,
  type UIMessage,
} from './types';

export interface ExtensionAiTransportOptions {
  /** Custom tool set to expose to the model when `enableTools` is active; defaults to built-in extension tools */
  tools?: ToolSet;
  /** Maximum multi-step tool execution rounds (default: 3) */
  maxSteps?: number;
}

/**
 * Convert structured UIMessage[] (parts[]) into standard ChatMessage[]
 * for context slicing and LLM submission.
 */
export function uiMessagesToApiMessages(
  messages: UIMessage[],
  systemPrompt?: string,
): ChatMessage[] {
  const apiMessages: ChatMessage[] = [];
  if (systemPrompt?.trim()) {
    apiMessages.push({ role: 'system', content: systemPrompt.trim() });
  }

  for (const msg of messages) {
    const text = getMessageText(msg).trim();
    if (!text) continue;
    apiMessages.push({
      role: msg.role,
      content: text,
    });
  }

  return apiMessages;
}

/**
 * Convert structured UIMessage[] (including multimodal image & document FileParts)
 * into Vercel AI SDK `ModelMessage[]`, applying context-round slicing.
 */
export function uiMessagesToModelMessages(
  messages: UIMessage[],
  systemPrompt?: string,
  contextRounds = 6,
): ModelMessage[] {
  const result: ModelMessage[] = [];
  if (systemPrompt?.trim()) {
    result.push({ role: 'system', content: systemPrompt.trim() });
  }

  const nonSystem = messages.filter((m) => m.role !== 'system');
  const sliced =
    contextRounds > 0 && nonSystem.length > contextRounds * 2
      ? nonSystem.slice(-contextRounds * 2)
      : nonSystem;

  for (const msg of sliced) {
    const text = getMessageText(msg).trim();
    const files = msg.parts.filter((p): p is FilePart => p.type === 'file');

    if (msg.role === 'user' && files.length > 0) {
      const contentParts: Array<
        { type: 'text'; text: string } | { type: 'image'; image: string; mediaType?: string }
      > = [];

      const textDocs: string[] = [];
      for (const file of files) {
        if (file.mediaType.startsWith('image/') && file.dataUrl) {
          contentParts.push({
            type: 'image',
            image: file.dataUrl,
            mediaType: file.mediaType,
          });
        } else if (file.textContent) {
          textDocs.push(
            `[附件: ${file.filename}]\n\`\`\`\n${file.textContent.slice(0, 12000)}\n\`\`\``,
          );
        }
      }

      const mergedText = [text, ...textDocs].filter(Boolean).join('\n\n');
      if (mergedText) {
        contentParts.push({ type: 'text', text: mergedText });
      }
      if (contentParts.length > 0) {
        result.push({ role: 'user', content: contentParts });
      }
      continue;
    }

    if (!text) continue;
    result.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: text,
    });
  }

  return result;
}

/**
 * Production transport backed directly by Vercel AI SDK (`streamText` + `@ai-sdk/openai-compatible`).
 * Natively handles SSE parsing, AbortSignal, retries, reasoning chunks, multimodal Vision/Files,
 * multi-step Tool Calling, URL sources, token usage, and structured enterprise error diagnostics.
 */
export function createExtensionAiTransport(
  transportOptions: ExtensionAiTransportOptions = {},
): ChatTransport {
  const maxSteps = transportOptions.maxSteps ?? 3;

  return {
    id: 'vercel-ai-sdk',
    name: 'Vercel AI SDK (OpenAI Compatible)',
    async run(req: ChatTransportRequest): Promise<void> {
      try {
        const [{ streamText, stepCountIs }, { resolveApiConfig, createAiSdkModel }] =
          await Promise.all([import('ai'), import('@/services/ai')]);

        const config = await resolveApiConfig(
          req.model,
          undefined,
          undefined,
          req.feature ?? 'chatStudio',
        );
        const model = createAiSdkModel(config);
        const modelMessages = uiMessagesToModelMessages(
          req.messages,
          req.systemPrompt,
          config.inferenceParams.contextRounds ?? 6,
        );
        const maxOutputTokens = config.inferenceParams.maxTokens;

        let activeTools: ToolSet | undefined;
        if (req.enableTools) {
          if (transportOptions.tools) {
            activeTools = transportOptions.tools;
          } else {
            const { createExtensionTools } = await import('./tools');
            activeTools = createExtensionTools();
          }
        }

        const result = streamText({
          model,
          messages: modelMessages,
          tools: activeTools,
          stopWhen: activeTools ? stepCountIs(maxSteps) : undefined,
          temperature: config.inferenceParams.temperature ?? 0.7,
          topP: config.inferenceParams.topP ?? 1.0,
          maxOutputTokens: maxOutputTokens && maxOutputTokens > 0 ? maxOutputTokens : undefined,
          presencePenalty:
            config.inferenceParams.presencePenalty !== 0
              ? config.inferenceParams.presencePenalty
              : undefined,
          frequencyPenalty:
            config.inferenceParams.frequencyPenalty !== 0
              ? config.inferenceParams.frequencyPenalty
              : undefined,
          maxRetries: 2,
          abortSignal: req.signal,
        });

        for await (const part of result.fullStream) {
          if (req.signal.aborted) break;

          switch (part.type) {
            case 'text-delta':
              req.emit({ type: 'text-delta', delta: part.text });
              break;
            case 'reasoning-delta':
              req.emit({ type: 'reasoning-delta', delta: part.text });
              break;
            case 'tool-call':
              req.emit({
                type: 'tool-call-start',
                toolCallId: part.toolCallId,
                toolName: part.toolName,
                args: (part.input as Record<string, unknown>) ?? {},
              });
              break;
            case 'tool-result':
              req.emit({
                type: 'tool-call-result',
                toolCallId: part.toolCallId,
                result: part.output,
              });
              break;
            case 'tool-error':
              req.emit({
                type: 'tool-call-error',
                toolCallId: part.toolCallId,
                errorText:
                  part.error instanceof Error ? part.error.message : String(part.error),
              });
              break;
            case 'source':
              if (part.sourceType === 'url') {
                req.emit({
                  type: 'source',
                  source: {
                    id: part.id,
                    title: part.title || part.url,
                    url: part.url,
                  },
                });
              }
              break;
            case 'error':
              throw part.error instanceof Error ? part.error : new Error(String(part.error));
          }
        }

        if (req.signal.aborted) return;

        const usage = await result.totalUsage;
        const promptTokens = usage.inputTokens ?? 0;
        const completionTokens = usage.outputTokens ?? 0;
        req.emit({
          type: 'finish',
          usage: {
            promptTokens,
            completionTokens,
            totalTokens: usage.totalTokens ?? promptTokens + completionTokens,
          },
        });
      } catch (err: unknown) {
        if (req.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        const diagnosed = diagnoseChatError(err);
        req.emit({
          type: 'error',
          code: diagnosed.code,
          message: diagnosed.message,
          retryable: diagnosed.retryable,
          action: diagnosed.action,
        });
      }
    },
  };
}
