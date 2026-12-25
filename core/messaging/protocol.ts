/**
 * 强类型跨上下文通信协议 (RPC Protocol Map)
 * 定义每种动作的输入参数与输出响应，TypeScript 编译器全程类型保障
 */

export interface ExtensionProtocol {
  // 基础系统与环境
  'get-current-tab': {
    request: void;
    response: { id?: number; url?: string; title?: string };
  };
  'ping': {
    request: { timestamp: number };
    response: { pong: boolean; time: number };
  };
  'set-badge': {
    request: { text: string; color?: string };
    response: { success: boolean };
  };

  // 窗口与页面路由
  'open-sidepanel': {
    request: void;
    response: { success: boolean; error?: string };
  };
  'open-options': {
    request: void;
    response: { success: boolean; error?: string };
  };

  // 向上兼容大写别称
  'GET_CURRENT_TAB': ExtensionProtocol['get-current-tab'];
  'PING': ExtensionProtocol['ping'];
  'SET_BADGE': ExtensionProtocol['set-badge'];
  'OPEN_SIDEPANEL': ExtensionProtocol['open-sidepanel'];
  'OPEN_OPTIONS': ExtensionProtocol['open-options'];
}

export type ActionName = keyof ExtensionProtocol;
