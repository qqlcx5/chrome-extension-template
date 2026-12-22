import { storage } from 'wxt/utils/storage';
import { chromeExtensionStorage } from '@/core/storage';

// unimport 只跟随 `export *` 的 specifier 做文件解析，不解析命名再导出。
// 显式命名再导出可保留 '@' 别名，从机制上避免扫描到 utils/@/... 的解析警告。
export {
  useExtensionStorage,
  type UseExtensionStorageOptions,
  chromeExtensionStorage,
  bindStoreToStorage,
} from '@/core/storage';

/**
 * WXT 强类型存储项定义
 */
export const darkModeStorage = storage.defineItem<boolean>('local:darkMode', {
  defaultValue: true,
});

export const userTokenStorage = storage.defineItem<string | null>('local:userToken', {
  defaultValue: null,
});

/**
 * 适用于 pinia-plugin-persistedstate 的 Chrome 扩展全局持久化存储适配器
 */
export const extensionPiniaStorage = chromeExtensionStorage;
