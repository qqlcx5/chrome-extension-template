import { createApp } from 'vue';
import { attachEventShield, vEventShield } from '@/core';
import AitmsExporterApp from './aitms/AitmsExporterApp.vue';
import 'virtual:uno.css';

export default defineContentScript({
  matches: ['https://aitms.anta.com/*'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: 'aitms-markdown-exporter-ui',
      position: 'inline',
      anchor: 'body',
      append: 'last',
      onMount: (container) => {
        attachEventShield(container, { keyboard: true, mouse: false });

        const app = createApp(AitmsExporterApp);
        app.directive('event-shield', vEventShield);
        app.mount(container);
        return app;
      },
      onRemove: (app) => {
        app?.unmount();
      },
    });

    ui.mount();
  },
});
