import { watch, type Ref } from 'vue';

export interface UiThemePreset {
  id: string;
  name: string;
  description: string;
  accent: string;
  accentHover: string;
  accentActive: string;
  darkAccent: string;
  darkAccentHover: string;
  darkAccentActive: string;
  vars: Record<string, string>;
  darkVars: Record<string, string>;
}

export const UI_THEME_PRESETS: UiThemePreset[] = [
  {
    id: 'system',
    name: 'Apple Blue (默认)',
    description: '默认 Apple HIG 经典蓝色主题，完全遵循 :root / .dark 令牌，无内联覆盖。',
    accent: '#007AFF',
    accentHover: '#0071E3',
    accentActive: '#0062CC',
    darkAccent: '#0A84FF',
    darkAccentHover: '#2E96FF',
    darkAccentActive: '#0071E3',
    vars: {},
    darkVars: {},
  },
  {
    id: 'indigo',
    name: 'Apple Indigo',
    description: '靛蓝专业工作台风格，适合研发与知识管理扩展。',
    accent: '#5856D6',
    accentHover: '#4B49C8',
    accentActive: '#3E3CB5',
    darkAccent: '#5E5CE6',
    darkAccentHover: '#7573EE',
    darkAccentActive: '#4E4CD4',
    vars: {
      '--ui-accent': '#5856D6',
      '--ui-accent-hover': '#4B49C8',
      '--ui-accent-active': '#3E3CB5',
    },
    darkVars: {
      '--ui-accent': '#5E5CE6',
      '--ui-accent-hover': '#7573EE',
      '--ui-accent-active': '#4E4CD4',
    },
  },
  {
    id: 'emerald',
    name: 'Apple Emerald',
    description: '翠绿自然风格，适合效率工具、阅读器与健康类扩展。',
    accent: '#28A745',
    accentHover: '#218838',
    accentActive: '#1C7430',
    darkAccent: '#30D158',
    darkAccentHover: '#4CD96E',
    darkAccentActive: '#24B849',
    vars: {
      '--ui-accent': '#28A745',
      '--ui-accent-hover': '#218838',
      '--ui-accent-active': '#1C7430',
    },
    darkVars: {
      '--ui-accent': '#30D158',
      '--ui-accent-hover': '#4CD96E',
      '--ui-accent-active': '#24B849',
    },
  },
  {
    id: 'violet',
    name: 'Apple Violet',
    description: '紫色创意与 AI 助手风格，突出智能交互层次。',
    accent: '#AF52DE',
    accentHover: '#9B3FD0',
    accentActive: '#8630B8',
    darkAccent: '#BF5AF2',
    darkAccentHover: '#CE7AF5',
    darkAccentActive: '#A742DB',
    vars: {
      '--ui-accent': '#AF52DE',
      '--ui-accent-hover': '#9B3FD0',
      '--ui-accent-active': '#8630B8',
    },
    darkVars: {
      '--ui-accent': '#BF5AF2',
      '--ui-accent-hover': '#CE7AF5',
      '--ui-accent-active': '#A742DB',
    },
  },
  {
    id: 'amber',
    name: 'Apple Amber',
    description: '暖橙高辨识度风格，适合标注、剪藏与提醒类扩展。',
    accent: '#E67E00',
    accentHover: '#CC6F00',
    accentActive: '#B36200',
    darkAccent: '#FF9F0A',
    darkAccentHover: '#FFB340',
    darkAccentActive: '#E68A00',
    vars: {
      '--ui-accent': '#E67E00',
      '--ui-accent-hover': '#CC6F00',
      '--ui-accent-active': '#B36200',
    },
    darkVars: {
      '--ui-accent': '#FF9F0A',
      '--ui-accent-hover': '#FFB340',
      '--ui-accent-active': '#E68A00',
    },
  },
];

const MANAGED_SKIN_VARS = [
  '--ui-accent',
  '--ui-accent-hover',
  '--ui-accent-active',
];

/**
 * 将皮肤变量同步写入 document.documentElement（确保 Teleport / Portal 与 color-mix() 同步换肤）。
 * 切回 system 时清除内联覆盖，还原 :root / .dark 默认值。
 */
export function applyUiSkin(skinId: string, isDark = false, target?: HTMLElement | null): void {
  const el = target ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;

  if (!skinId || skinId === 'system') {
    for (const key of MANAGED_SKIN_VARS) {
      el.style.removeProperty(key);
    }
    return;
  }

  const preset = UI_THEME_PRESETS.find((item) => item.id === skinId);
  if (!preset) return;

  const vars = isDark ? preset.darkVars : preset.vars;
  for (const key of MANAGED_SKIN_VARS) {
    const val = vars[key];
    if (val) {
      el.style.setProperty(key, val);
    } else {
      el.style.removeProperty(key);
    }
  }
}

/**
 * 响应式同步皮肤与明暗模式到 document.documentElement，兼容跨页面与 Teleport 弹窗。
 */
export function useUiSkinSync(skinGetter: () => string | undefined, isDark: Ref<boolean>): void {
  watch(
    [skinGetter, isDark],
    ([skin, dark]) => {
      applyUiSkin(skin || 'system', Boolean(dark));
    },
    { immediate: true },
  );
}
