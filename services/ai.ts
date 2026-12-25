import { generateText, streamText, type ModelMessage } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { useSettingsStore } from '@/stores';
import { browser } from 'wxt/browser';
import { extractWebContent } from '@/services/extractor';
import type { AiProviderConfig, AiInferenceParameters } from '@/types/ai';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TokenStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface StreamChatOptions {
  messages: ChatMessage[];
  model?: string;
  apiKey?: string;
  baseURL?: string;
  feature?: 'chatStudio' | 'sidepanel' | 'selection' | 'summary';
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  contextRounds?: number;
  stream?: boolean;
  maxRetries?: number;
  customHeaders?: Record<string, string>;
  signal?: AbortSignal;
  onChunk?: (delta: string, accumulated: string) => void;
  onReasoningChunk?: (delta: string, accumulated: string) => void;
  onFinish?: (fullText: string, stats: TokenStats) => void;
  onError?: (error: Error) => void;
}

export interface StreamChatHandle {
  abort: () => void;
  promise: Promise<string>;
}

export interface ResolvedAiConfig {
  model: string;
  baseURL: string;
  apiKey: string;
  customHeaders: Record<string, string>;
  inferenceParams: AiInferenceParameters;
  provider?: AiProviderConfig;
}

/**
 * 标准化 Base URL：自动剔除末尾斜杠、移除可能误加的 /chat/completions，并智能补齐网络协议
 */
export function normalizeBaseUrl(url?: string): string {
  if (!url) return '';
  let clean = url.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    clean = clean.replace(/\/chat\/completions$/, '');
  }
  if (!/^https?:\/\//i.test(clean) && !clean.startsWith('/')) {
    if (clean.includes('localhost') || clean.includes('127.0.0.1')) {
      clean = `http://${clean}`;
    } else {
      clean = `https://${clean}`;
    }
  }
  return clean;
}

/**
 * 估算文本大致 Token 数量（当上游服务未返回 usage 时的兜底估算）
 */
function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3);
}

/**
 * 安全获取当前扩展设置（兼容 Pinia、Background Service Worker、Content Script 与测试环境）
 */
async function getStoredSettings(): Promise<Record<string, any>> {
  try {
    const store = useSettingsStore();
    return {
      model: store.selectedModel,
      selectedModel: store.selectedModel,
      openaiKey: store.openaiKey,
      deepseekKey: store.deepseekKey,
      endpoint: store.customEndpoint,
      customEndpoint: store.customEndpoint,
      providers: store.providers,
      inferenceParams: store.inferenceParams,
      featureRouting: store.featureRouting,
    };
  } catch {
    // Fallback to browser.storage.local when outside Pinia setup context
  }

  const g = globalThis as any;
  const storageApi =
    (typeof browser !== 'undefined' && browser?.storage) ||
    g?.browser?.storage ||
    g?.chrome?.storage;

  if (storageApi?.local) {
    try {
      const local = await storageApi.local.get('settings');
      if (local?.settings) {
        return typeof local.settings === 'string' ? JSON.parse(local.settings) : local.settings;
      }
    } catch {
      // Ignore storage read failure in non-extension contexts
    }
  }

  return {};
}

/**
 * 获取完整 API 与推理配置（统一兼容 OpenAI Chat Completions 规范）
 */
export async function resolveApiConfig(
  customModel?: string,
  customKey?: string,
  customEndpoint?: string,
  feature?: 'chatStudio' | 'sidepanel' | 'selection' | 'summary',
): Promise<ResolvedAiConfig> {
  const settings = await getStoredSettings();

  const providers: AiProviderConfig[] = settings.providers || [];
  const inferenceParams: AiInferenceParameters = settings.inferenceParams || {
    temperature: 0.7,
    topP: 1.0,
    maxTokens: 4096,
    presencePenalty: 0.0,
    frequencyPenalty: 0.0,
    contextRounds: 6,
    stream: true,
    timeoutMs: 60000,
  };

  let targetModel = customModel;
  if (!targetModel && feature && settings.featureRouting) {
    const routingKey = `${feature}Model` as keyof typeof settings.featureRouting;
    targetModel = settings.featureRouting[routingKey];
  }
  const finalModel: string = targetModel || settings.selectedModel || settings.model || 'gpt-6.1-sol';

  let matchedProvider: AiProviderConfig | undefined;

  if (customEndpoint) {
    matchedProvider = {
      id: 'adhoc',
      name: '自定义端点',
      icon: 'i-lucide-server',
      enabled: true,
      baseUrl: customEndpoint,
      apiKey: customKey || settings.openaiKey || '',
      models: [{ id: finalModel, name: finalModel, providerId: 'adhoc' }],
    };
  } else {
    matchedProvider =
      providers.find((p) => p.enabled && p.models?.some((m) => m.id === finalModel)) ||
      providers.find((p) => p.id === 'custom' && p.enabled) ||
      providers.find((p) => p.enabled) ||
      providers[0];
  }

  const rawBase =
    customEndpoint ||
    matchedProvider?.baseUrl ||
    settings.endpoint ||
    settings.customEndpoint ||
    'https://api.openai.com/v1';
  const baseURL = normalizeBaseUrl(rawBase);
  const apiKey = customKey || matchedProvider?.apiKey || settings.openaiKey || '';
  const customHeaders = { ...(matchedProvider?.customHeaders || {}) };

  return {
    model: finalModel,
    baseURL,
    apiKey,
    customHeaders,
    inferenceParams,
    provider: matchedProvider,
  };
}

/**
 * 基于 Vercel AI SDK (@ai-sdk/openai-compatible) 构建统一语言模型实例
 */
export function createAiSdkModel(
  config: ResolvedAiConfig,
  extraHeaders?: Record<string, string>,
) {
  const isLocalOrNoKey =
    config.baseURL.includes('localhost') ||
    config.baseURL.includes('127.0.0.1') ||
    config.baseURL.includes(':11434');

  if (!config.apiKey && !isLocalOrNoKey) {
    throw new Error('未配置 API 密钥，请在扩展【偏好设置 (Options)】中填入 API Key 后重试。');
  }

  const provider = createOpenAICompatible({
    name: config.provider?.id || 'openai-compatible',
    baseURL: config.baseURL,
    apiKey: config.apiKey || 'ollama',
    headers: {
      ...config.customHeaders,
      ...(extraHeaders || {}),
    },
    includeUsage: true,
  });

  return provider.chatModel(config.model);
}

/**
 * 截断历史对话轮数，保留全部 system prompt
 */
export function sliceContextMessages(
  messages: ChatMessage[],
  contextRounds: number,
): ModelMessage[] {
  let processed = [...messages];
  if (contextRounds > 0 && processed.length > contextRounds * 2 + 1) {
    const systemMsgs = processed.filter((m) => m.role === 'system');
    const nonSystemMsgs = processed.filter((m) => m.role !== 'system');
    processed = [...systemMsgs, ...nonSystemMsgs.slice(-contextRounds * 2)];
  }
  return processed.map((m) => ({
    role: m.role,
    content: m.content,
  }));
}

/**
 * 远程模型列表探测：向服务商 /v1/models 发起探测
 */
export async function fetchRemoteModels(
  providerId: string,
): Promise<{ success: boolean; models: string[]; error?: string }> {
  const settings = await getStoredSettings();

  const provider = settings.providers?.find((p: any) => p.id === providerId) || settings.providers?.[0];
  if (!provider) return { success: false, models: [], error: '未找到该服务商配置' };
  if (!provider.baseUrl) return { success: false, models: [], error: '该服务商未配置 Base URL' };

  const baseURL = normalizeBaseUrl(provider.baseUrl);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(provider.customHeaders || {}),
    };
    if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }

    const res = await fetch(`${baseURL}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const errText = await res.text();
      return { success: false, models: [], error: `HTTP ${res.status}: ${errText.slice(0, 100)}` };
    }

    const data = await res.json();
    const rawList = Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : (data.models || []);
    const models = rawList
      .map((item: any) => (typeof item === 'string' ? item : item.id || item.name))
      .filter(Boolean) as string[];

    return { success: true, models };
  } catch (err: any) {
    clearTimeout(timeoutId);
    return { success: false, models: [], error: err.message || '网络连接超时或无法访问' };
  }
}

/**
 * 针对特定服务商与模型进行连通性与 Ping 延时测试（基于 Vercel AI SDK generateText）
 */
export async function testProviderConnection(
  providerId: string,
  modelId?: string,
): Promise<{ success: boolean; latencyMs: number; reply?: string; error?: string }> {
  const startTime = Date.now();
  const settings = await getStoredSettings();

  const provider = settings.providers?.find((p: any) => p.id === providerId) || settings.providers?.[0];
  if (!provider) {
    return { success: false, latencyMs: 0, error: '未找到服务商配置' };
  }

  const modelName = modelId || provider.models?.[0]?.id || 'gpt-6.1-sol';
  const baseURL = normalizeBaseUrl(provider.baseUrl);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const sdkProvider = createOpenAICompatible({
      name: provider.id || 'provider-test',
      baseURL,
      apiKey: provider.apiKey || 'ollama',
      headers: provider.customHeaders || {},
    });

    const result = await generateText({
      model: sdkProvider.chatModel(modelName),
      prompt: 'Ping',
      maxOutputTokens: 15,
      maxRetries: 0,
      abortSignal: controller.signal,
    });

    clearTimeout(timeoutId);
    return {
      success: true,
      latencyMs: Date.now() - startTime,
      reply: result.text || 'Pong',
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    return {
      success: false,
      latencyMs: Date.now() - startTime,
      error: err?.message || String(err),
    };
  }
}

/**
 * 测试 AI 服务连通性（基于 Vercel AI SDK generateText）
 */
export async function testAiConnection(
  customModel?: string,
  customKey?: string,
  customEndpoint?: string,
): Promise<{ success: boolean; latencyMs: number; reply?: string; error?: string }> {
  const startTime = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const config = await resolveApiConfig(customModel, customKey, customEndpoint);
    const model = createAiSdkModel(config);

    const result = await generateText({
      model,
      prompt: 'Hi',
      maxOutputTokens: 15,
      maxRetries: 0,
      abortSignal: controller.signal,
    });

    clearTimeout(timeoutId);
    return {
      success: true,
      latencyMs: Date.now() - startTime,
      reply: result.text || 'Pong',
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    return {
      success: false,
      latencyMs: Date.now() - startTime,
      error: err?.message || String(err),
    };
  }
}

/**
 * 通用流式大模型调用引擎（基于 Vercel AI SDK streamText + @ai-sdk/openai-compatible）
 * 自动接管 SSE 解析、AbortSignal 中断、指数退避重试、思维链 (reasoning-delta) 与 Usage 统计
 */
export function streamChat(options: StreamChatOptions): StreamChatHandle {
  const controller = new AbortController();
  const signal = options.signal || controller.signal;

  const run = async (): Promise<string> => {
    let accumulated = '';
    let accumulatedReasoning = '';

    try {
      const config = await resolveApiConfig(
        options.model,
        options.apiKey,
        options.baseURL,
        options.feature,
      );

      const model = createAiSdkModel(config, options.customHeaders);
      const contextRounds = options.contextRounds ?? config.inferenceParams.contextRounds ?? 6;
      const messages = sliceContextMessages(options.messages, contextRounds);
      const maxOutputTokens = options.max_tokens ?? config.inferenceParams.maxTokens;

      const result = streamText({
        model,
        messages,
        temperature: options.temperature ?? config.inferenceParams.temperature ?? 0.7,
        topP: options.top_p ?? config.inferenceParams.topP ?? 1.0,
        maxOutputTokens: maxOutputTokens && maxOutputTokens > 0 ? maxOutputTokens : undefined,
        presencePenalty:
          options.presence_penalty ??
          (config.inferenceParams.presencePenalty !== 0
            ? config.inferenceParams.presencePenalty
            : undefined),
        frequencyPenalty:
          options.frequency_penalty ??
          (config.inferenceParams.frequencyPenalty !== 0
            ? config.inferenceParams.frequencyPenalty
            : undefined),
        maxRetries: options.maxRetries ?? 2,
        abortSignal: signal,
      });

      for await (const part of result.fullStream) {
        if (signal.aborted) break;
        if (part.type === 'text-delta') {
          accumulated += part.text;
          options.onChunk?.(part.text, accumulated);
        } else if (part.type === 'reasoning-delta') {
          accumulatedReasoning += part.text;
          options.onReasoningChunk?.(part.text, accumulatedReasoning);
        } else if (part.type === 'error') {
          throw part.error instanceof Error ? part.error : new Error(String(part.error));
        }
      }

      if (signal.aborted) {
        return accumulated;
      }

      const usage = await result.totalUsage;
      const fallbackPrompt = options.messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);
      const fallbackCompletion = estimateTokens(accumulated);
      const promptTokens = usage.inputTokens ?? fallbackPrompt;
      const completionTokens = usage.outputTokens ?? fallbackCompletion;
      const stats: TokenStats = {
        promptTokens,
        completionTokens,
        totalTokens: usage.totalTokens ?? promptTokens + completionTokens,
      };

      options.onFinish?.(accumulated, stats);
      return accumulated;
    } catch (err: any) {
      if (signal.aborted || err?.name === 'AbortError') {
        return accumulated;
      }
      const errorObj = err instanceof Error ? err : new Error(String(err));
      options.onError?.(errorObj);
      throw errorObj;
    }
  };

  return {
    abort: () => controller.abort(),
    promise: run(),
  };
}

export interface GeneratedImageItem {
  url?: string;
  b64Json?: string;
  revisedPrompt?: string;
}

export interface GenerateImageOptions {
  prompt: string;
  model?: string;
  size?: '1024x1024' | '1792x1024' | '1024x1792';
  n?: number;
  signal?: AbortSignal;
}

/**
 * 调用 OpenAI 兼容 /images/generations 端点生成图像（支持 DALL-E 3 / GPT-Image / Flux 代理网关）
 */
export async function generateAiImage(
  options: GenerateImageOptions,
): Promise<GeneratedImageItem[]> {
  const config = await resolveApiConfig(options.model);
  const isLocalOrNoKey =
    config.baseURL.includes('localhost') ||
    config.baseURL.includes('127.0.0.1') ||
    config.baseURL.includes(':11434');

  if (!config.apiKey && !isLocalOrNoKey) {
    throw new Error('未配置 API 密钥，请在扩展【偏好设置 (Options)】中填入 API Key 后重试。');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...config.customHeaders,
  };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const res = await fetch(`${config.baseURL}/images/generations`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: options.model || 'dall-e-3',
      prompt: options.prompt,
      size: options.size || '1024x1024',
      n: options.n ?? 1,
    }),
    signal: options.signal,
  });

  if (!res.ok) {
    let msg = `图像生成失败 [HTTP ${res.status}]`;
    try {
      const json = await res.json();
      if (json?.error?.message) msg = json.error.message;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(msg);
  }

  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : [];
  return list.map((item: any) => ({
    url: item.url,
    b64Json: item.b64_json,
    revisedPrompt: item.revised_prompt,
  }));
}

/**
 * 智能管线 1：结合 Defuddle 网页正文提取器，进行网页一键 3 句核心摘要
 */
export async function summarizePageWithDefuddle(
  docOrHtml: Document | string,
  url = window.location.href,
  options?: Omit<StreamChatOptions, 'messages'>,
): Promise<StreamChatHandle> {
  const extracted = await extractWebContent(docOrHtml, url);
  const prompt = `网页标题：${extracted.title}\n\n网页正文：\n${extracted.content.slice(0, 8000)}`;

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是一位资深内容分析专家。请根据提供的网页正文，提炼出 3-5 条核心论点，并给出 1 句精炼的全局结论。请使用清晰的 Markdown 列表形式输出，禁止废话寒暄。',
    },
    { role: 'user', content: prompt },
  ];

  return streamChat({ feature: 'summary', ...options, messages });
}

/**
 * 智能管线 2：代码逻辑解释与重构优化
 */
export function explainAndOptimizeCode(
  code: string,
  language = 'TypeScript',
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `你是一位顶级 ${language} 架构师。请对用户提供的代码进行专业分析：\n1. 解释核心实现思路与执行流；\n2. 指出潜在的边界漏洞、性能瓶颈或坏味道；\n3. 给出重构优化后的完整优雅实现（附带 Markdown 代码块与注释）。`,
    },
    { role: 'user', content: `\`\`\`${language}\n${code}\n\`\`\`` },
  ];

  return streamChat({ ...options, messages });
}

/**
 * 智能管线 3：学术语法与期刊级英语润色
 */
export function academicPolish(
  text: string,
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是一位资深国际顶级期刊（Nature / IEEE）资深审稿人。请对用户提供的段落进行学术级精细润色，消除口语化用词，增强句式衔接与学术严谨度。\n请按如下格式输出：\n### 润色后内容\n[润色后的段落]\n\n### 核心修改点说明\n- 修改理由 1\n- 修改理由 2',
    },
    { role: 'user', content: text },
  ];

  return streamChat({ ...options, messages });
}

/**
 * 智能管线 4：双语精准流式翻译
 */
export function bilingualTranslate(
  text: string,
  targetLang = '中文',
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `你是一位精通跨国母语化表达的翻译官。请将用户的内容翻译为地道流利的${targetLang}。直接输出译文文本，保留原有段落换行与 Markdown 格式。`,
    },
    { role: 'user', content: text },
  ];

  return streamChat({ feature: 'selection', ...options, messages });
}

/**
 * 通用助手工具函数：提炼内容摘要
 */
export function summarizeContent(
  text: string,
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是一位高效专业的内容摘要助手。请针对用户提供的内容，以精炼、结构化的 Markdown 列表提炼出 3-5 条核心论点，禁止冗余寒暄。',
    },
    { role: 'user', content: text },
  ];
  return streamChat({ feature: 'summary', ...options, messages });
}

/**
 * 通用助手工具函数：通俗解释术语或概念
 */
export function explainContent(
  text: string,
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是一位知识渊博、表达通俗的讲解专家。请针对用户选中的概念、术语或句子，用简洁易懂的语言进行解释，必要时举一个简短生动的例子。请使用 Markdown 格式排版。',
    },
    { role: 'user', content: text },
  ];
  return streamChat({ feature: 'selection', ...options, messages });
}

/**
 * 通用助手工具函数：专业双语翻译
 */
export function translateContent(
  text: string,
  targetLang = '中文',
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  return bilingualTranslate(text, targetLang, options);
}

/**
 * 通用助手工具函数：文字修饰与润色
 */
export function polishContent(
  text: string,
  options?: Omit<StreamChatOptions, 'messages'>,
): StreamChatHandle {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是一位资深文学与技术编辑。请在保留原意的前提下，优化用户的语言表达，修正语病，增强段落的表现力与流畅度。直接返回润色后的版本。',
    },
    { role: 'user', content: text },
  ];
  return streamChat({ ...options, messages });
}
