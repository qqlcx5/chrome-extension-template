export interface DiagnosedChatError {
  code: string;
  message: string;
  retryable: boolean;
  action?: 'retry' | 'open-settings';
}

/**
 * Convert raw LLM / HTTP / network errors into actionable Chinese enterprise diagnostics
 * with explicit recovery guidance (never swallow or show opaque status codes alone).
 */
export function diagnoseChatError(err: unknown): DiagnosedChatError {
  const raw = err instanceof Error ? err.message : String(err || '未知错误');
  const statusCode =
    typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : undefined;

  const lower = raw.toLowerCase();

  if (raw.includes('未配置 API 密钥') || lower.includes('api key is missing')) {
    return {
      code: 'MISSING_API_KEY',
      message: '尚未配置 API Key，请先前往「偏好设置」填写服务商密钥。',
      retryable: false,
      action: 'open-settings',
    };
  }

  if (statusCode === 401 || statusCode === 403 || /\b(401|403)\b/.test(raw)) {
    return {
      code: 'AUTH_ERROR',
      message: `鉴权失败 (${statusCode ?? '401/403'})：API Key 无效、已过期或无当前模型调用权限。`,
      retryable: false,
      action: 'open-settings',
    };
  }

  if (statusCode === 404 || /\b404\b/.test(raw)) {
    return {
      code: 'MODEL_NOT_FOUND',
      message: '接口路径或模型不存在 (404)：请检查「偏好设置」中的 Base URL 与模型 ID。',
      retryable: false,
      action: 'open-settings',
    };
  }

  if (statusCode === 429 || /\b429\b/.test(raw) || lower.includes('rate limit')) {
    return {
      code: 'RATE_LIMITED',
      message: '请求过于频繁或账户额度不足 (429)：请稍后重试或检查服务商配额。',
      retryable: true,
      action: 'retry',
    };
  }

  if (
    (statusCode !== undefined && statusCode >= 500 && statusCode < 600) ||
    /\b50[0234]\b/.test(raw) ||
    lower.includes('bad gateway') ||
    lower.includes('service unavailable')
  ) {
    return {
      code: 'GATEWAY_ERROR',
      message: `模型网关异常 (${statusCode ?? '5xx'})：上游服务暂时不可用或代理端点无响应，可稍后重试或在「偏好设置」中切换服务商。`,
      retryable: true,
      action: 'open-settings',
    };
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('econnrefused') ||
    lower.includes('timeout')
  ) {
    return {
      code: 'NETWORK_ERROR',
      message: '网络连接失败或超时：无法连通目标 API 地址，请检查网络、代理或 Base URL 配置。',
      retryable: true,
      action: 'open-settings',
    };
  }

  return {
    code: 'UNKNOWN_ERROR',
    message: raw,
    retryable: true,
    action: 'retry',
  };
}
