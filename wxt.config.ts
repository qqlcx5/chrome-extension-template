import { defineConfig } from 'wxt';
import type { Plugin } from 'vite';

/**
 * Vite 8 (Rolldown) 默认以原始 UTF-8 输出字符串字面量，会把第三方库（如 KaTeX）中的
 * `\uFFFF` 等转义还原为原始 Unicode 非字符字节（0xEF 0xBF 0xBF）。
 * Chrome MV3 加载 content script 时使用严格的 `base::IsStringUTF8`，会拒绝此类非字符并报错：
 * "无法为内容脚本加载 ... 该文件采用的不是 UTF-8 编码"。
 * 此插件在产出 JS chunk 时将所有 Chrome 拒绝的 Unicode 非字符重新转义为 ASCII `\uXXXX`。
 */
const CHROME_INVALID_UTF8_RE =
  /[\uFDD0-\uFDEF\uFFFE\uFFFF\u{1FFFE}\u{1FFFF}\u{2FFFE}\u{2FFFF}\u{3FFFE}\u{3FFFF}\u{4FFFE}\u{4FFFF}\u{5FFFE}\u{5FFFF}\u{6FFFE}\u{6FFFF}\u{7FFFE}\u{7FFFF}\u{8FFFE}\u{8FFFF}\u{9FFFE}\u{9FFFF}\u{AFFFE}\u{AFFFF}\u{BFFFE}\u{BFFFF}\u{CFFFE}\u{CFFFF}\u{DFFFE}\u{DFFFF}\u{EFFFE}\u{EFFFF}\u{FFFFE}\u{FFFFF}\u{10FFFE}\u{10FFFF}]/gu;

function escapeChromeInvalidUtf8(): Plugin {
  return {
    name: 'escape-chrome-invalid-utf8',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && CHROME_INVALID_UTF8_RE.test(item.code)) {
          CHROME_INVALID_UTF8_RE.lastIndex = 0;
          item.code = item.code.replace(CHROME_INVALID_UTF8_RE, (char) =>
            Array.from(
              { length: char.length },
              (_, i) => `\\u${char.charCodeAt(i).toString(16).padStart(4, '0')}`,
            ).join(''),
          );
        }
      }
    },
  };
}

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue', '@wxt-dev/unocss'],
  vite: () => ({
    plugins: [escapeChromeInvalidUtf8()],
  }),
  unocss: {
    excludeEntrypoints: ['background'],
  },
  manifest: {
    permissions: [
      'storage',
      'sidePanel',
      'contextMenus',
      'activeTab',
      'tabs',
      'alarms',
    ],
    host_permissions: ['<all_urls>'],
    commands: {
      _execute_action: {
        suggested_key: {
          default: 'Ctrl+Shift+Y',
          mac: 'Command+Shift+Y',
        },
        description: '打开扩展快捷弹窗',
      },
      'open-sidepanel': {
        suggested_key: {
          default: 'Ctrl+Shift+S',
          mac: 'Command+Shift+S',
        },
        description: '打开右侧工作台侧边栏',
      },
      'quick-extract': {
        suggested_key: {
          default: 'Ctrl+Shift+E',
          mac: 'Command+Shift+E',
        },
        description: '快捷提取当前网页正文',
      },
    },
  },
  webExt: {
    chromiumArgs: ['--user-data-dir=./.wxt/chrome-data'],
    openDevtools: true,
  },
});
