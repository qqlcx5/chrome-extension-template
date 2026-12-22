import {
  sendMessage,
  sendToTab,
  broadcastMessage,
  onMessage,
  type ExtensionProtocol,
  type ActionName,
} from '@/core/messaging';

// unimport 只跟随 `export *` 的 specifier 做文件解析，不解析命名再导出。
// 显式命名再导出可保留 '@' 别名，从机制上避免扫描到 utils/@/... 的解析警告。
export {
  sendMessage,
  sendToTab,
  broadcastMessage,
  onMessage,
  type ExtensionProtocol,
  type ActionName,
} from '@/core/messaging';

// 兼容既有命名别名
export type ExtensionMessages = ExtensionProtocol;
export type MessageKey = ActionName;
export const sendToBackground = sendMessage;
export const onExtensionMessage = onMessage;
