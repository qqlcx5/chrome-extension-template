interface RawTreeNodeData {
  id?: string | number;
  name?: string;
  label?: string;
  path?: string;
  caseNum?: number;
  children?: RawTreeNodeData[];
}

interface VueTreeNodeEl extends Element {
  __vue__?: {
    node?: {
      data?: RawTreeNodeData;
    };
  };
}

interface SerializedSelectedModule {
  id: string;
  name: string;
  path: string;
  caseNum: number;
  descendantIds: string[];
  isAll: boolean;
}

const CHANNEL = 'AITMS_MD_BRIDGE';

function collectDescendantIds(node: RawTreeNodeData): string[] {
  const ids: string[] = [];
  if (node.id !== undefined && node.id !== null && String(node.id) !== '-1') {
    ids.push(String(node.id));
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      ids.push(...collectDescendantIds(child));
    }
  }
  return ids;
}

function readCurrentSelectedModule(): SerializedSelectedModule | null {
  const currentEl = document.querySelector('.el-tree-node.is-current') as VueTreeNodeEl | null;
  const data = currentEl?.__vue__?.node?.data;
  if (!data) return null;

  const id = String(data.id ?? '-1');
  const isAll = id === '-1';
  const name = data.name || data.label || (isAll ? '全部用例' : '未命名模块');
  const path = data.path || (isAll ? '/全部用例' : `/${name}`);
  const caseNum = typeof data.caseNum === 'number' ? data.caseNum : 0;

  return {
    id,
    name,
    path,
    caseNum,
    descendantIds: isAll ? [] : collectDescendantIds(data),
    isAll,
  };
}

export default defineContentScript({
  matches: ['https://aitms.anta.com/*'],
  world: 'MAIN',
  runAt: 'document_idle',
  main() {
    let lastSignature = '';
    let notifyTimer: ReturnType<typeof setTimeout> | null = null;

    const pushCurrentModule = (force = false) => {
      const selected = readCurrentSelectedModule();
      const sig = selected ? `${selected.id}|${selected.name}|${selected.caseNum}` : 'null';
      if (!force && sig === lastSignature) return;
      lastSignature = sig;
      window.postMessage(
        {
          channel: CHANNEL,
          type: 'SELECTED_MODULE_STATE',
          payload: selected,
        },
        window.location.origin,
      );
    };

    const schedulePush = (delay = 120) => {
      if (notifyTimer) clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => pushCurrentModule(false), delay);
    };

    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const msg = event.data as { channel?: string; type?: string } | null;
      if (msg?.channel !== CHANNEL) return;
      if (msg.type === 'REQUEST_SELECTED_MODULE') {
        pushCurrentModule(true);
      }
    });

    // Listen for clicks inside the Element UI module tree
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target as Element | null;
        if (target?.closest('.el-tree-node__content, .el-tree')) {
          schedulePush(100);
          setTimeout(() => pushCurrentModule(false), 350);
        }
      },
      true,
    );

    window.addEventListener('hashchange', () => {
      schedulePush(300);
    });

    // Initial sync after SPA renders tree
    setTimeout(() => pushCurrentModule(true), 800);
  },
});
