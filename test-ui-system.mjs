import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_ROOT,
  buildArtifacts,
  extractCodeBlock,
  getDocsTopic,
  loadOrBuildManifest,
  renderThemeCss,
  runCli,
  runDoctor,
  runInit,
  searchArtifacts,
} from './scripts/ui-cli.mjs';
import { MCP_TOOLS, callMcpTool, handleJsonRpc } from './scripts/ui-mcp.mjs';
import { UI_THEME_PRESETS, applyUiSkin } from './utils/uiTheme.ts';

console.log('=== [UI System Verification] 验证 Agent-Ready UI System 核心能力 ===\n');

// 1. 验证 Manifest 与 36 个受管组件单一真相源提取
console.log('1. 验证 vue-component-meta 单一真相源提取与确定性构建...');
const manifest = loadOrBuildManifest(DEFAULT_ROOT);
assert.equal(manifest.counts.components, 36, '应提取出 36 个受管 UI 组件');
assert.equal(manifest.counts.exported, 36, '全部 36 个 UI 组件应从 barrel 导出');
assert.ok(manifest.counts.templates >= 5, '应至少包含 5 个项目原生模板');
const btn = manifest.components.find((c) => c.name === 'Button');
assert.ok(btn && btn.props.some((p) => p.name === 'variant'), 'Button 应包含 variant prop');
const checkRes = buildArtifacts(DEFAULT_ROOT, { check: true });
assert.equal(checkRes.ok, true, `构建产物应与源码字节级一致，漂移项: ${(checkRes.drifted || []).join(', ')}`);
console.log('✓ 单一真相源提取与字节级确定性校验通过！\n');

// 2. 验证中英文双语检索 (MiniSearch + Intl.Segmenter zh-CN)
console.log('2. 验证中英文双语检索 (MiniSearch + zh-CN 分词)...');
const enHits = searchArtifacts(manifest, 'Pagination');
assert.ok(enHits.results.some((r) => r.name === 'Pagination'), '英文检索应命中 Pagination');
const zhHits = searchArtifacts(manifest, '侧边栏工作台');
assert.ok(zhHits.results.some((r) => r.kind === 'template' && r.name === 'sidepanel-workspace'), '中文检索应命中 sidepanel-workspace 模板');
const themeHits = searchArtifacts(manifest, '靛蓝');
assert.ok(themeHits.results.some((r) => r.kind === 'theme' && r.name === 'indigo'), '中文检索应命中 indigo 主题');
console.log('✓ 中英文双语检索验证通过！\n');

// 3. 验证语义主题 CSS 输出与运行时 applyUiSkin 同步
console.log('3. 验证主题预设 CSS 生成与 applyUiSkin DOM 同步...');
const indigo = UI_THEME_PRESETS.find((s) => s.id === 'indigo');
assert.ok(indigo, '应存在 indigo 主题预设');
const cssBlock = renderThemeCss(indigo);
assert.ok(cssBlock.includes('--ui-accent: #5856D6;') && cssBlock.includes('--ui-accent: #5E5CE6;'), 'theme css 应包含亮暗模式覆盖');
const mockStyle = new Map();
const mockEl = {
  style: {
    setProperty: (k, v) => mockStyle.set(k, v),
    removeProperty: (k) => mockStyle.delete(k),
  },
};
applyUiSkin('indigo', false, mockEl);
assert.equal(mockStyle.get('--ui-accent'), '#5856D6', '非 system 皮肤应写入 --ui-accent');
applyUiSkin('system', false, mockEl);
assert.equal(mockStyle.size, 0, '切回 system 应清除全部内联覆盖');
console.log('✓ 主题预设与运行时皮肤同步验证通过！\n');

// 4. 验证隔离临时目录 init 幂等性、模板脚手架防覆盖与回退 checker
console.log('4. 验证隔离目录 init 幂等性、template 防覆盖与 doctor 体检...');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-system-test-'));
try {
  const init1 = runInit(tmpDir);
  assert.ok(init1.results.every((r) => r.status === 'created'), '首次 init 应创建全部托管文件');
  const init2 = runInit(tmpDir);
  assert.ok(init2.results.every((r) => r.status === 'unchanged'), '二次 init 应全部 unchanged 保持幂等');

  const tplMd = fs.readFileSync(path.join(DEFAULT_ROOT, 'docs/ui/templates/popup-quick-panel.md'), 'utf8');
  const vueCode = extractCodeBlock(tplMd, 'vue');
  assert.ok(vueCode && vueCode.includes('<script lang="ts" setup>'), '模板应可提取完整 Vue SFC 代码块');

  const scaffoldTarget = path.join(tmpDir, 'PopupDemo.vue');
  assert.equal(runCli(['template', 'popup-quick-panel', '--out', scaffoldTarget], DEFAULT_ROOT), 0);
  assert.ok(fs.existsSync(scaffoldTarget), 'template --out 应生成目标文件');
  assert.equal(runCli(['template', 'popup-quick-panel', '--out', scaffoldTarget], DEFAULT_ROOT), 1, '无 --force 应拒绝覆盖已有文件');
  assert.equal(runCli(['template', 'popup-quick-panel', '--out', scaffoldTarget, '--force'], DEFAULT_ROOT), 0, '带 --force 应允许覆盖');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
const doctorRes = runDoctor(DEFAULT_ROOT);
assert.equal(doctorRes.ok, true, `doctor 应全部通过: ${JSON.stringify(doctorRes.checks)}`);
assert.equal(doctorRes.metrics.hexColorsUi, 0, 'components/ui/ 硬编码 #hex 必须保持 0');
console.log('✓ init 幂等性、template 防覆盖与 doctor 棘轮校验通过！\n');

// 5. 验证零依赖 stdio MCP Server JSON-RPC 2.0 协议与 9 个工具
console.log('5. 验证 stdio MCP Server JSON-RPC 2.0 协议与工具调用...');
assert.equal(MCP_TOOLS.length, 9, 'MCP Server 应暴露 9 个标准工具');
const initResp = handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
assert.equal(initResp.result.serverInfo.name, 'chrome-vue-ui');
assert.equal(handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }), null, 'notification 不应返回响应');
const listResp = handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
assert.equal(listResp.result.tools.length, 9);
const compCall = callMcpTool('get_ui_component', { name: 'Button' }, DEFAULT_ROOT);
assert.ok(!compCall.isError && compCall.content[0].text.includes('"name": "Button"'));
const missingCall = callMcpTool('get_ui_component', { name: 'NonExistentWidget' }, DEFAULT_ROOT);
assert.equal(missingCall.isError, true, '不存在的组件应返回 isError: true');
const invalidMethod = handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'unknown/method' });
assert.equal(invalidMethod.error.code, -32601);
assert.ok(getDocsTopic(manifest, 'tokens')?.title.includes('Semantic CSS Tokens'));
console.log('✓ MCP Server 协议与全部工具调用验证通过！\n');

console.log('🎉 Agent-Ready UI System 全部自动化测试 100% 通过！');
