/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    // 1. 禁止循环依赖（硬红线）
    {
      name: 'no-circular',
      severity: 'error',
      comment: '禁止模块间出现循环依赖，避免初始化顺序与重构雪崩',
      from: {},
      to: { circular: true },
    },

    // 2. 禁止跨 feature 访问内部文件（精简版 FSD / 垂直切片硬红线）
    {
      name: 'no-cross-feature-internals',
      severity: 'error',
      comment: 'features/<A> 只能通过 features/<B>/index.ts 访问其他切片，禁止直接引用内部文件',
      from: { path: '^features/([^/]+)/' },
      to: {
        path: '^features/([^/]+)/(?!index\\.ts$).+',
        pathNot: '^features/$1/',
      },
    },

    // 3. shared / core / lib / utils / types 下层不得反向依赖 entrypoints 或 features
    {
      name: 'no-shared-to-app',
      severity: 'error',
      comment: '底层共享模块（core / lib / utils / types / components/ui）禁止反向依赖 entrypoints 或 features',
      from: { path: '^(core|lib|utils|types|components/ui)/' },
      to: { path: '^(entrypoints|features)/' },
    },

    // 4. 通用 UI 组件（components/ui）禁止直接依赖业务 services / stores
    {
      name: 'no-ui-primitives-to-domain',
      severity: 'error',
      comment: 'components/ui 只放无业务通用组件，禁止直接 import services / stores / entrypoints',
      from: { path: '^components/ui/' },
      to: { path: '^(services|stores|entrypoints)/' },
    },

    // 5. 纯领域模块（services/aitop/hours.ts 等）禁止依赖 Vue 或 entrypoints
    {
      name: 'no-domain-to-ui',
      severity: 'error',
      comment: 'services/ 领域逻辑禁止反向依赖 Vue 组件或 entrypoints 视图',
      from: { path: '^services/' },
      to: { path: '^(entrypoints|components)/' },
    },

    // 6. 渐进提醒：entrypoints 视图直接绕过 adapters 引用 webdav/db 等底层实现
    {
      name: 'warn-raw-db-or-webdav-in-view',
      severity: 'warn',
      comment: '视图组件尽量通过 composable / feature API 访问持久化层，而非直接依赖 services/db 或 services/aitop/webdav',
      from: { path: '^entrypoints/.*\\.(vue)$' },
      to: { path: '^services/(db\\.ts|aitop/webdav\\.ts)$' },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules|\\.wxt|\\.output|prototypes|docs|scripts',
    },
    exclude: {
      path: 'node_modules|\\.wxt|\\.output|prototypes|docs|scripts|__tests__',
    },
    tsPreCompilationDeps: false,
    tsConfig: {
      fileName: '.wxt/tsconfig.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.vue', '.json'],
    },
  },
};
