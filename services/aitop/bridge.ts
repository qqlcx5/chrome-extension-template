import { browser } from 'wxt/browser';
import { defineExtensionMessaging } from '@webext-core/messaging';
import type { AitopSession } from '@/types/aitop';

export const AITOP_ORIGIN = 'https://aitop.anta.com';
export const AITOP_TAB_PATTERN = `${AITOP_ORIGIN}/*`;
export const AITOP_SESSION_KEY = 'aitop_session';
export const AITOP_PENDING_QUICK_ADD_KEY = 'aitop_pending_quick_add';

export interface AitopFetchRequest {
  url: string;
  method: 'GET' | 'POST' | 'PUT';
  body?: string;
}

export interface AitopFetchResult {
  ok: boolean;
  status: number;
  json?: unknown;
  error?: string;
}

export interface AitopPingResult {
  ok: boolean;
  username?: string;
  userId?: string;
}

interface AitopBridgeProtocol {
  aitopFetch(data: AitopFetchRequest): AitopFetchResult;
  aitopPing(): AitopPingResult;
}

export const aitopBridge = defineExtensionMessaging<AitopBridgeProtocol>();

export function buildAitopAuthHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Parse-Application-Id': 'ANTA',
    'X-Parse-Session-Token': token,
    'X-PROXIMA-IN-SETTINGS': 'false',
    lang: 'zh-CN',
  };
}

export function formatAitopHttpError(status: number, nonJson = false): string {
  if (status === 401) {
    return 'AITOP 登录态已过期（HTTP 401），请打开或刷新任意 AITOP 页面后重试';
  }
  return nonJson
    ? `响应不是 JSON（HTTP ${status}，登录态可能已过期）`
    : `HTTP ${status}`;
}

export async function loadStoredAitopSession(): Promise<AitopSession | null> {
  const raw = await browser.storage.local.get(AITOP_SESSION_KEY);
  return (raw[AITOP_SESSION_KEY] as AitopSession | undefined) ?? null;
}

/**
 * 统一的 AITOP 请求出口：
 * 1. 优先通过 @webext-core/messaging 强类型 RPC 让已登录的 AITOP 标签页同源代发；
 * 2. 没有打开标签页或内容脚本未就绪时，退回扩展存储的 session token 直连；
 * 3. 统一处理 HTTP 401 登录态过期提示，绝不静默吞错。
 */
export async function sendAitopRequest(
  url: string,
  method: 'GET' | 'POST' | 'PUT',
  body?: string,
): Promise<AitopFetchResult> {
  const tabs = await browser.tabs.query({ url: AITOP_TAB_PATTERN });
  const tab = tabs.find((t) => t.id != null);
  if (tab?.id != null) {
    try {
      const res = await aitopBridge.sendMessage('aitopFetch', { url, method, body }, tab.id);
      if (res && typeof res === 'object' && 'ok' in res) return res;
    } catch {
      /* 内容脚本未就绪或页面刚刷新，退回直连 */
    }
  }

  const session = await loadStoredAitopSession();
  if (!session?.token) {
    return { ok: false, status: 0, error: '没有 AITOP 登录态，请先打开并登录 AITOP 页面' };
  }

  try {
    const res = await fetch(url, {
      method,
      headers: buildAitopAuthHeaders(session.token),
      body: method === 'GET' ? undefined : body,
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, status: res.status, error: formatAitopHttpError(res.status, true) };
    }
    if (res.status === 401) {
      return { ok: false, status: 401, json, error: formatAitopHttpError(401) };
    }
    return { ok: res.ok, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
}
