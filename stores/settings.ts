import { defineStore } from 'pinia';
import { extensionPiniaStorage } from '@/utils/storage';

export type UiThemeMode = 'light' | 'dark' | 'auto';
export type UiSkinId = 'system' | 'indigo' | 'emerald' | 'violet' | 'amber';

export interface SettingsState {
  theme: UiThemeMode;
  skin: UiSkinId;
  showBadge: boolean;
  contentUiEnabled: boolean;
}

export const useSettingsStore = defineStore('settings', {
  state: (): SettingsState => ({
    theme: 'light',
    skin: 'system',
    showBadge: true,
    contentUiEnabled: true,
  }),
  actions: {
    setTheme(theme: UiThemeMode) {
      this.theme = theme;
    },
    setSkin(skin: UiSkinId) {
      this.skin = skin;
    },
    resetSettings() {
      this.theme = 'light';
      this.skin = 'system';
      this.showBadge = true;
      this.contentUiEnabled = true;
    },
  },
  persist: {
    storage: extensionPiniaStorage,
  },
});
