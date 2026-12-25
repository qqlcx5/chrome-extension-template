import type { ExtensionProtocol, ActionName } from '../core/messaging';

export * from '../core/messaging';

// 兼容既有命名别名（sendToBackground / onExtensionMessage 已由 core/messaging 统一导出）
export type ExtensionMessages = ExtensionProtocol;
export type MessageKey = ActionName;
