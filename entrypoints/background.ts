import { onMessage, createLogger } from '@/core';
import { browser } from 'wxt/browser';

const logger = createLogger('Background');

async function openSidePanelForActiveWindow(): Promise<{ success: boolean; error?: string }> {
  try {
    const sidePanel = (globalThis as any).chrome?.sidePanel;
    if (!sidePanel?.open) {
      return { success: false, error: '当前浏览器不支持 sidePanel API' };
    }
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.windowId) {
      await sidePanel.open({ windowId: tab.windowId });
      return { success: true };
    }
    return { success: false, error: '未找到活跃浏览器窗口' };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

export default defineBackground(() => {
  logger.info('Background Service Worker 已启动');

  // 1. Ping 健康检测
  const handlePing = async () => ({ pong: true, time: Date.now() });
  onMessage('ping', handlePing);
  onMessage('PING', handlePing);

  // 2. 获取当前活跃标签页信息
  const handleGetCurrentTab = async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    return {
      id: tab?.id,
      url: tab?.url,
      title: tab?.title,
    };
  };
  onMessage('get-current-tab', handleGetCurrentTab);
  onMessage('GET_CURRENT_TAB', handleGetCurrentTab);

  // 3. 设置扩展图标角标
  const handleSetBadge = async (payload: { text: string; color?: string }) => {
    try {
      await browser.action.setBadgeText({ text: payload.text || '' });
      if (payload.color) {
        await browser.action.setBadgeBackgroundColor({ color: payload.color });
      }
      return { success: true };
    } catch {
      return { success: false };
    }
  };
  onMessage('set-badge', handleSetBadge);
  onMessage('SET_BADGE', handleSetBadge);

  // 4. 打开侧边栏
  onMessage('open-sidepanel', openSidePanelForActiveWindow);
  onMessage('OPEN_SIDEPANEL', openSidePanelForActiveWindow);

  // 5. 打开偏好设置页
  const handleOpenOptions = async () => {
    try {
      await browser.runtime.openOptionsPage();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  };
  onMessage('open-options', handleOpenOptions);
  onMessage('OPEN_OPTIONS', handleOpenOptions);

  // 6. 快捷键响应
  if (browser.commands?.onCommand) {
    browser.commands.onCommand.addListener(async (command) => {
      if (command === 'open-sidepanel') {
        await openSidePanelForActiveWindow();
      }
    });
  }
});
