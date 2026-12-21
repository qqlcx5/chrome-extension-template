import { defineConfig } from 'wxt';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const chromeProfileDir = resolve(projectRoot, '.wxt/chrome-data');
mkdirSync(chromeProfileDir, { recursive: true });

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue', '@wxt-dev/unocss'],
  dev: {
    server: {
      port: 3100,
      origin: 'http://localhost:3100',
    },
  },
  unocss: {
    excludeEntrypoints: ['background'],
  },
  vite: () => ({
    plugins: [
      {
        name: 'escape-chrome-nonchars',
        generateBundle(_options, bundle) {
          const nonCharRegex = /[\uFDD0-\uFDEF\uFFFE\uFFFF]/g;
          for (const item of Object.values(bundle)) {
            if (item.type === 'chunk' && typeof item.code === 'string' && nonCharRegex.test(item.code)) {
              item.code = item.code.replace(nonCharRegex, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
            }
          }
        },
      },
    ],
  }),
  manifest: {
    name: 'AITOP 研发工作台',
    short_name: 'AITOP工作台',
    version: '1.0.0',
    description: '面向研发的 AITOP 个人工作台：双栏与全宽表格执行视图、周月历排期、状态流转、工时对账直写与批量处理助手',
    browser_specific_settings: {
      gecko: {
        id: 'aitop-workbench@local.extension',
      },
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    permissions: [
      'storage',
      'sidePanel',
      'contextMenus',
      'alarms',
      'cookies',
      'tabs',
      'scripting',
    ],
    host_permissions: [
      'https://qoder.com/*',
      'https://aitop.anta.com/*',
      'https://aitms.anta.com/*',
      'http://127.0.0.1:8787/*',
    ],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    commands: {
      _execute_action: {
        suggested_key: {
          default: 'Ctrl+Shift+Y',
          mac: 'Command+Shift+Y',
        },
        description: '打开 AITOP 研发工作台弹窗',
      },
      'open-sidepanel': {
        suggested_key: {
          default: 'Ctrl+Shift+S',
          mac: 'Command+Shift+S',
        },
        description: '在侧边栏打开 AITOP 工作台',
      },
      'open-aitop-board': {
        suggested_key: {
          default: 'Ctrl+Shift+B',
          mac: 'Command+Shift+B',
        },
        description: '全屏打开 AITOP 研发工作台',
      },
    },
  },
  webExt: {
    keepProfileChanges: true,
    chromiumProfile: chromeProfileDir,
    openDevtools: true
  },
});
