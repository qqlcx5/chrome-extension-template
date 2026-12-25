#!/usr/bin/env node
/**
 * Single-source-of-truth Agent-Ready UI System CLI for chrome-vue-template.
 * Powered by vue-component-meta + vue/compiler-sfc + minisearch (with Intl.Segmenter zh-CN).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createChecker, createCheckerByJson } from 'vue-component-meta';
import { parse as parseSfc } from 'vue/compiler-sfc';
import MiniSearch from 'minisearch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT = path.resolve(__dirname, '..');

const HEX_COLOR_RE = /(?<!&)#[0-9a-fA-F]{3,8}\b/g;
const ARBITRARY_Z_RE = /\bz-\[(\d+)\]/g;
const Z_LADDER_VALUES = new Set([20, 30, 40, 50, 60, 70, 80, 90, 100]);
const Z_LADDER = [
  { name: 'sticky', value: 20, usage: 'Sticky headers / pinned table columns' },
  { name: 'header', value: 30, usage: 'Top navigation bars & sticky toolbars' },
  { name: 'dock', value: 40, usage: 'Floating dock / action bars' },
  { name: 'drawer', value: 50, usage: 'Slide-over drawers & side panels' },
  { name: 'cmd', value: 60, usage: 'Command palette & date picker popovers' },
  { name: 'modal', value: 70, usage: 'Dialogs & modal backdrops' },
  { name: 'popover', value: 80, usage: 'Select / Dropdown / Popover / Tooltip' },
  { name: 'toast', value: 90, usage: 'Global toast notifications' },
  { name: 'lightbox', value: 100, usage: 'Fullscreen image lightbox preview' },
];

const MANAGED_START = '<!-- UI_SYSTEM:START -->';
const MANAGED_END = '<!-- UI_SYSTEM:END -->';

const COMPONENT_GROUPS = {
  Button: 'action',
  DropdownMenu: 'action',
  SegmentedControl: 'action',
  Input: 'form',
  DecimalInput: 'form',
  Textarea: 'form',
  Checkbox: 'form',
  Switch: 'form',
  RadioGroup: 'form',
  Select: 'form',
  Slider: 'form',
  DatePicker: 'form',
  DateRangePicker: 'form',
  DialogContent: 'overlay',
  Popover: 'overlay',
  Tooltip: 'overlay',
  Toast: 'overlay',
  ImageLightbox: 'overlay',
  Card: 'display',
  Badge: 'display',
  Avatar: 'display',
  Kbd: 'display',
  Skeleton: 'display',
  Empty: 'display',
  Progress: 'display',
  MarkdownViewer: 'display',
  AccordionItem: 'navigation',
  Pagination: 'navigation',
  Table: 'table',
  TableHeader: 'table',
  TableBody: 'table',
  TableFooter: 'table',
  TableRow: 'table',
  TableHead: 'table',
  TableCell: 'table',
  TableEmpty: 'table',
};

const STRUCTURAL_COMPONENTS = new Set([
  'TableBody',
  'TableFooter',
  'TableHeader',
]);

const NON_INTERACTIVE_COMPONENTS = new Set([
  'Avatar',
  'Badge',
  'Card',
  'Empty',
  'Kbd',
  'MarkdownViewer',
  'Progress',
  'Skeleton',
  'Table',
  'TableBody',
  'TableCell',
  'TableEmpty',
  'TableFooter',
  'TableHeader',
  'TableRow',
]);

export const CLI_SCHEMA = {
  bin: 'pnpm ui',
  script: 'scripts/ui-cli.mjs',
  commands: [
    { name: 'init', description: 'Idempotently maintain managed UI_SYSTEM blocks in AGENTS.md / CLAUDE.md / GEMINI.md and project SKILL.md', flags: ['--json'] },
    { name: 'build', description: 'Deterministically generate docs/ui/ui-manifest.json, llms.txt, llms-full.txt, and component-scores.json', flags: ['--check', '--json'] },
    { name: 'list', description: 'List managed UI components with group, export status, props count, usage count, and audit grade', flags: ['--group <group>', '--json'] },
    { name: 'component <Name>', description: 'Inspect extracted props, emits, slots, exposed members, usage references, and audit breakdown', flags: ['--json'] },
    { name: 'search <query>', description: 'Search components, props, semantic tokens, shortcuts, themes, and templates (zh-CN + en)', flags: ['--json'] },
    { name: 'docs [topic]', description: 'Read design system topic docs (overview|tokens|themes|z-index|motion|a11y|rules|templates|cli)', flags: ['--json'] },
    { name: 'tokens', description: 'Output semantic CSS tokens, UnoCSS palette, shortcuts, motion, z-index ladder, and themes', flags: ['--json'] },
    { name: 'theme [list|show <id>|css <id>]', description: 'Inspect theme presets or output pasteable CSS override variables', flags: ['--json'] },
    { name: 'template [id]', description: 'List, preview, or scaffold project-native Vue templates (--out <path> [--force])', flags: ['--out <path>', '--force', '--json'] },
    { name: 'audit', description: 'Run 7-dimension machine-measured component quality audit', flags: ['--write', '--json'] },
    { name: 'doctor', description: 'Verify artifact freshness, docs drift, layer boundaries, and ratchet debt baseline', flags: ['--update-baseline', '--json'] },
    { name: 'manifest', description: 'Print full machine-readable UI manifest JSON', flags: ['--json'] },
  ],
};

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function readTextIfExists(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (['node_modules', '.output', '.wxt', '.git', '.agents'].includes(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function createMetaChecker(rootAbs) {
  const tsconfigPath = path.join(rootAbs, 'tsconfig.json');
  const wxtTsconfigPath = path.join(rootAbs, '.wxt', 'tsconfig.json');
  const checkerOptions = {
    forceUseTs: true,
    schema: false,
    printer: { newLine: 1 },
  };
  if (fs.existsSync(tsconfigPath) && fs.existsSync(wxtTsconfigPath)) {
    return createChecker(tsconfigPath, checkerOptions);
  }
  return createCheckerByJson(
    rootAbs,
    {
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        jsx: 'preserve',
        paths: { '@/*': ['./*'] },
      },
      include: ['components/ui/**/*.vue', 'components/ui/**/*.ts'],
    },
    checkerOptions,
  );
}

function parseBarrelExports(rootAbs) {
  const exported = new Set();
  const barrelFiles = [
    path.join(rootAbs, 'components', 'ui', 'index.ts'),
    path.join(rootAbs, 'components', 'ui', 'table', 'index.ts'),
  ];
  for (const file of barrelFiles) {
    const src = readTextIfExists(file);
    for (const m of src.matchAll(/export\s*\{\s*default\s+as\s+([A-Z][A-Za-z0-9_]*)\b/g)) {
      exported.add(m[1]);
    }
  }
  return exported;
}

function parseDocumentedComponents(rootAbs) {
  const docPath = path.join(rootAbs, 'docs', 'UI_COMPONENTS.md');
  const src = readTextIfExists(docPath);
  const documented = new Set();
  if (!src) return documented;
  const headingMatches = src.matchAll(/^###\s+\d+\.\s+([A-Z][A-Za-z0-9_]*)/gm);
  for (const m of headingMatches) {
    documented.add(m[1]);
  }
  const importMatches = src.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*['"]@\/components\/ui['"]/g);
  for (const m of importMatches) {
    for (const id of m[1].matchAll(/\b([A-Z][A-Za-z0-9_]*)\b/g)) {
      documented.add(id[1]);
    }
  }
  return documented;
}

function extractCssTokens(rootAbs) {
  const cssPath = path.join(rootAbs, 'assets', 'ui-tokens.css');
  const src = readTextIfExists(cssPath);
  const light = {};
  const dark = {};
  const motion = {};
  if (!src) return { file: 'assets/ui-tokens.css', light, dark, motion };

  const rootMatch = src.match(/:root\s*,\s*:host\s*\{([\s\S]*?)\}/);
  if (rootMatch) {
    for (const m of rootMatch[1].matchAll(/(--ui-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      const key = m[1].trim();
      const val = m[2].trim();
      if (key.includes('duration') || key.includes('ease')) {
        motion[key] = val;
      } else {
        light[key] = val;
      }
    }
  }

  const darkMatch = src.match(/\.dark\s*,\s*:host\(\.dark\)\s*\{([\s\S]*?)\}/);
  if (darkMatch) {
    for (const m of darkMatch[1].matchAll(/(--ui-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      dark[m[1].trim()] = m[2].trim();
    }
  }

  return { file: 'assets/ui-tokens.css', light, dark, motion };
}

function extractUnoConfig(rootAbs) {
  const unoPath = path.join(rootAbs, 'uno.config.ts');
  const src = readTextIfExists(unoPath);
  const shortcuts = [];
  const uiColors = {};
  const appleColors = {};

  for (const m of src.matchAll(/\[\s*['"]([a-z0-9-]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\]/g)) {
    shortcuts.push({ name: m[1], classes: m[2] });
  }

  const uiIdx = src.indexOf('ui: {');
  if (uiIdx !== -1) {
    const start = uiIdx + 'ui: {'.length;
    const end = src.indexOf('},', start);
    if (end !== -1) {
      const block = src.slice(start, end);
      for (const m of block.matchAll(/['"]?([a-z0-9-]+)['"]?\s*:\s*['"]([^'"]+)['"]/g)) {
        uiColors[`ui-${m[1]}`] = m[2];
      }
    }
  }

  const appleIdx = src.indexOf('apple: {');
  if (appleIdx !== -1) {
    const start = appleIdx + 'apple: {'.length;
    const sub = src.slice(start);
    let depth = 1;
    let endOffset = sub.length;
    for (let i = 0; i < sub.length; i++) {
      if (sub[i] === '{') depth++;
      else if (sub[i] === '}') {
        depth--;
        if (depth === 0) {
          endOffset = i;
          break;
        }
      }
    }
    const appleBlock = sub.slice(0, endOffset);
    for (const m of appleBlock.matchAll(/([a-z]+)\s*:\s*\{([\s\S]*?)\}/g)) {
      const group = m[1];
      const inner = {};
      for (const kv of m[2].matchAll(/([A-Za-z]+)\s*:\s*['"]([^'"]+)['"]/g)) {
        inner[kv[1]] = kv[2];
      }
      appleColors[group] = inner;
    }
    for (const m of appleBlock.matchAll(/^\s*([a-z]+)\s*:\s*['"]([^'"]+)['"]\s*,?$/gm)) {
      if (!appleColors[m[1]]) appleColors[m[1]] = m[2];
    }
  }

  return { file: 'uno.config.ts', shortcuts, uiColors, appleColors };
}

function extractThemes(rootAbs) {
  const themePath = path.join(rootAbs, 'utils', 'uiTheme.ts');
  const src = readTextIfExists(themePath);
  const skins = [];
  if (!src) return { file: 'utils/uiTheme.ts', skins };

  const arrMatch = src.match(/UI_THEME_PRESETS\s*:\s*UiThemePreset\[\]\s*=\s*\[([\s\S]*?)\n\];/);
  if (!arrMatch) return { file: 'utils/uiTheme.ts', skins };

  const body = arrMatch[1];
  const chunks = [];
  let depth = 0;
  let objStart = -1;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (body[i] === '}') {
      depth--;
      if (depth === 0 && objStart !== -1) {
        chunks.push(body.slice(objStart, i + 1));
        objStart = -1;
      }
    }
  }

  for (const chunk of chunks) {
    const getField = (name) => chunk.match(new RegExp(`${name}:\\s*'([^']*)'`))?.[1] || '';
    const parseVars = (blockName) => {
      const out = {};
      const bm = chunk.match(new RegExp(`${blockName}:\\s*\\{([\\s\\S]*?)\\}`));
      if (bm) {
        for (const kv of bm[1].matchAll(/'(--ui-[a-z0-9-]+)'\s*:\s*'([^']+)'/g)) {
          out[kv[1]] = kv[2];
        }
      }
      return out;
    };
    const id = getField('id');
    if (!id) continue;
    skins.push({
      id,
      name: getField('name'),
      description: getField('description'),
      accent: getField('accent'),
      accentHover: getField('accentHover'),
      accentActive: getField('accentActive'),
      darkAccent: getField('darkAccent'),
      darkAccentHover: getField('darkAccentHover'),
      darkAccentActive: getField('darkAccentActive'),
      vars: parseVars('vars'),
      darkVars: parseVars('darkVars'),
    });
  }

  return { file: 'utils/uiTheme.ts', skins };
}

function extractTemplates(rootAbs) {
  const tplDir = path.join(rootAbs, 'docs', 'ui', 'templates');
  if (!fs.existsSync(tplDir)) return [];
  const files = fs.readdirSync(tplDir).filter((f) => f.endsWith('.md')).sort();
  return files.map((file) => {
    const relPath = `docs/ui/templates/${file}`;
    const content = fs.readFileSync(path.join(tplDir, file), 'utf8');
    const id = file.replace(/\.md$/, '');
    const title = content.match(/^#\s+(.+)$/m)?.[1]?.trim() || id;
    const summary = content.match(/^>\s+(.+)$/m)?.[1]?.trim() || '';
    const componentsUsed = Array.from(
      new Set(
        Array.from(content.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*['"]@\/components\/ui['"]/g))
          .flatMap((m) => Array.from(m[1].matchAll(/\b([A-Z][A-Za-z0-9_]*)\b/g)).map((x) => x[1])),
      ),
    ).sort();
    return { id, title, summary, path: relPath, componentsUsed };
  });
}

export function extractCodeBlock(markdown, lang = 'vue') {
  const re = new RegExp(`\`\`\`${lang}\\n([\\s\\S]*?)\\n\`\`\``);
  return markdown.match(re)?.[1] ?? null;
}

function collectUsageMap(rootAbs, componentNames) {
  const usageMap = new Map(componentNames.map((n) => [n, { files: [], testFiles: [] }]));
  const scanFiles = walkFiles(rootAbs, (f) => /\.(vue|ts|tsx|mjs)$/.test(f));

  for (const abs of scanFiles) {
    const rel = toPosix(path.relative(rootAbs, abs));
    if (rel.startsWith('components/ui/') || rel.startsWith('docs/') || rel.startsWith('scripts/')) continue;
    const src = fs.readFileSync(abs, 'utf8');
    const isTest = /(^|\/)(test-[^/]+|__tests__\/|.*\.test\.|.*\.spec\.)/.test(rel);
    const uiImportRe = /from\s+['"]@\/components\/ui(?:\/[^'"]*)?['"]/;
    if (!uiImportRe.test(src) && !isTest) continue;

    for (const name of componentNames) {
      const re = new RegExp(`\\b${name}\\b`);
      if (re.test(src)) {
        const entry = usageMap.get(name);
        if (isTest) {
          if (!entry.testFiles.includes(rel)) entry.testFiles.push(rel);
        } else if (!entry.files.includes(rel)) {
          entry.files.push(rel);
        }
      }
    }
  }
  return usageMap;
}

function scanCodebaseMetrics(rootAbs) {
  const allVue = walkFiles(rootAbs, (f) => f.endsWith('.vue'));
  let rawButtons = 0;
  let rawInputs = 0;
  let hexColorsUi = 0;
  let hexColorsAll = 0;
  let arbitraryZOutOfLadder = 0;
  const zViolations = [];
  const hexUiDetails = [];
  const rawButtonFiles = [];

  for (const abs of allVue) {
    const rel = toPosix(path.relative(rootAbs, abs));
    const src = fs.readFileSync(abs, 'utf8');
    const { descriptor } = parseSfc(src, { filename: abs });
    const tpl = descriptor.template?.content || '';
    const isUi = rel.startsWith('components/ui/');

    if (!isUi) {
      const btns = (tpl.match(/<button\b/g) || []).length;
      const inps = (tpl.match(/<input\b/g) || []).length;
      rawButtons += btns;
      rawInputs += inps;
      if (btns > 0) rawButtonFiles.push({ file: rel, count: btns });
    }

    const hexMatches = src.match(HEX_COLOR_RE) || [];
    hexColorsAll += hexMatches.length;
    if (isUi) {
      hexColorsUi += hexMatches.length;
      if (hexMatches.length > 0) {
        hexUiDetails.push({ file: rel, count: hexMatches.length, sample: [...new Set(hexMatches)].slice(0, 5) });
      }
    }

    ARBITRARY_Z_RE.lastIndex = 0;
    let zm;
    while ((zm = ARBITRARY_Z_RE.exec(src)) !== null) {
      const zVal = Number(zm[1]);
      if (!Z_LADDER_VALUES.has(zVal)) {
        arbitraryZOutOfLadder++;
        zViolations.push({ file: rel, match: zm[0] });
      }
    }
  }

  return {
    totalVueFiles: allVue.length,
    rawButtons,
    rawInputs,
    hexColorsUi,
    hexColorsAll,
    arbitraryZOutOfLadder,
    zViolations,
    hexUiDetails,
    rawButtonFiles,
  };
}

function gradeFromScore(score, hasBlocking) {
  let grade = 'F';
  if (score >= 90) grade = 'A';
  else if (score >= 80) grade = 'B';
  else if (score >= 70) grade = 'C';
  else if (score >= 60) grade = 'D';
  if (hasBlocking && (grade === 'A' || grade === 'B')) return 'C';
  return grade;
}

function computeComponentAudit(comp, rootAbs) {
  const abs = path.join(rootAbs, comp.path);
  const src = fs.readFileSync(abs, 'utf8');
  const { descriptor } = parseSfc(src, { filename: abs });
  const tpl = descriptor.template?.content || '';
  const script = (descriptor.scriptSetup?.content || '') + '\n' + (descriptor.script?.content || '');
  const findings = [];
  let hasBlocking = false;

  // 1. Type Contract & Props Hygiene (20)
  let typeScore = 20;
  if (/defineProps\s*\(\s*\[/.test(script) || /defineEmits\s*\(\s*\[/.test(script)) {
    typeScore -= 10;
    findings.push('Uses runtime array defineProps/defineEmits instead of TypeScript generics');
  }
  const anyProps = comp.props.filter((p) => /\bany\b/.test(p.type));
  if (anyProps.length > 0) {
    typeScore -= Math.min(10, anyProps.length * 4);
    findings.push(`Has untyped any prop(s): ${anyProps.map((p) => p.name).join(', ')}`);
  }

  // 2. A11y & Headless Primitives (20)
  let a11yScore = 20;
  if (!NON_INTERACTIVE_COMPONENTS.has(comp.name)) {
    const usesReka = /from\s+['"]reka-ui['"]/.test(script);
    const hasAriaOrRole = /\b(aria-|role=)/.test(tpl) || /\bfocus-visible:/.test(src);
    const rawBtns = (tpl.match(/<button\b/g) || []).length;
    if (!usesReka && !hasAriaOrRole) {
      a11yScore -= 8;
      findings.push('Interactive primitive lacks Reka UI primitive or explicit ARIA/focus-visible cues');
    }
    if (!usesReka && rawBtns > 0 && !/\b(aria-label|role=|type=)/.test(tpl)) {
      a11yScore -= 4;
      findings.push('Contains raw <button> without explicit type/aria-label');
    }
  }

  // 3. Token & Color Compliance (15)
  const hexCount = (src.match(HEX_COLOR_RE) || []).length;
  let tokenScore = 15;
  if (hexCount > 0) {
    tokenScore = Math.max(0, 15 - hexCount * 3);
    findings.push(`Contains ${hexCount} hardcoded #hex color literal(s)`);
  }

  // 4. Dark Mode & Theme Readiness (15)
  let darkScore = 15;
  if (!STRUCTURAL_COMPONENTS.has(comp.name)) {
    const hasColorClasses = /\b(bg-|text-|border-)/.test(src);
    const hasDarkOrSemantic = /\bdark:/.test(src) || /\b(bg|text|border|ring)-ui-/.test(src) || /var\(--/.test(src);
    if (hasColorClasses && !hasDarkOrSemantic) {
      darkScore = 6;
      findings.push('Uses color utility classes without dark: or semantic ui-* tokens');
    }
  }

  // 5. Layer Boundary Isolation (10, BLOCKING)
  let layerScore = 10;
  const badImport = script.match(/from\s+['"]@\/(services|stores|entrypoints|features)(?:\/|['"])/);
  if (badImport) {
    layerScore = 0;
    hasBlocking = true;
    findings.push(`[BLOCKING] Imports upper layer: ${badImport[0]}`);
  }

  // 6. Barrel Export & Docs Coverage (10, BLOCKING if unexported)
  let barrelScore = 10;
  if (!comp.exported) {
    barrelScore -= 6;
    hasBlocking = true;
    findings.push('[BLOCKING] Component is not exported from components/ui/index.ts');
  }
  if (!comp.documented) {
    barrelScore -= 4;
    findings.push('Component is not indexed in docs/UI_COMPONENTS.md');
  }

  // 7. Reuse & Verification (10)
  let reuseScore = 4;
  if (comp.usageCount >= 3) reuseScore = 9;
  else if (comp.usageCount >= 1) reuseScore = 7;
  if (comp.testCount > 0) reuseScore = Math.min(10, reuseScore + 2);

  const total = typeScore + a11yScore + tokenScore + darkScore + layerScore + barrelScore + reuseScore;
  const grade = gradeFromScore(total, hasBlocking);

  return {
    name: comp.name,
    group: comp.group,
    path: comp.path,
    score: total,
    grade,
    hasBlocking,
    dimensions: {
      typeContract: typeScore,
      a11yPrimitives: a11yScore,
      tokenCompliance: tokenScore,
      darkThemeReadiness: darkScore,
      layerBoundary: layerScore,
      barrelAndDocs: barrelScore,
      reuseAndVerification: reuseScore,
    },
    findings,
  };
}

export function extractManifestAndScores(rootAbs = DEFAULT_ROOT) {
  const uiDir = path.join(rootAbs, 'components', 'ui');
  const vueFiles = walkFiles(uiDir, (f) => f.endsWith('.vue'));
  const checker = createMetaChecker(rootAbs);
  const exportedSet = parseBarrelExports(rootAbs);
  const documentedSet = parseDocumentedComponents(rootAbs);
  const names = vueFiles.map((f) => path.basename(f, '.vue'));
  const usageMap = collectUsageMap(rootAbs, names);

  const components = vueFiles.map((abs) => {
    const rel = toPosix(path.relative(rootAbs, abs));
    const name = path.basename(abs, '.vue');
    let meta = { props: [], events: [], slots: [], exposed: [] };
    try {
      meta = checker.getComponentMeta(abs);
    } catch {
      // Fallback gracefully in isolated environments
    }

    const props = (meta.props || [])
      .filter((p) => !p.global)
      .map((p) => ({
        name: p.name,
        type: p.type,
        required: Boolean(p.required),
        default: p.default ?? null,
        description: p.description || '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const emits = (meta.events || [])
      .map((e) => ({
        name: e.name,
        type: e.type || 'unknown',
        description: e.description || '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const slots = (meta.slots || [])
      .map((s) => ({
        name: s.name,
        type: s.type || '{}',
        description: s.description || '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const exposed = (meta.exposed || [])
      .filter((x) => !x.name.startsWith('$'))
      .map((x) => ({
        name: x.name,
        type: x.type || 'unknown',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const usage = usageMap.get(name) || { files: [], testFiles: [] };

    return {
      name,
      group: COMPONENT_GROUPS[name] || 'other',
      path: rel,
      importPath: '@/components/ui',
      exported: exportedSet.has(name),
      documented: documentedSet.has(name),
      props,
      emits,
      slots,
      exposed,
      usageCount: usage.files.length,
      usageFiles: usage.files.sort(),
      testCount: usage.testFiles.length,
    };
  });

  const cssTokens = extractCssTokens(rootAbs);
  const uno = extractUnoConfig(rootAbs);
  const themes = extractThemes(rootAbs);
  const templates = extractTemplates(rootAbs);

  const manifest = {
    schemaVersion: 1,
    project: 'chrome-vue-template',
    stack: {
      framework: 'Vue 3 + WXT (Manifest V3) + TypeScript',
      primitives: 'Reka UI v2 + CVA + cn()',
      styling: 'UnoCSS (presetWind3 + presetAttributify + presetIcons @iconify-json/lucide)',
      componentRoot: 'components/ui',
      barrel: '@/components/ui',
    },
    counts: {
      components: components.length,
      exported: components.filter((c) => c.exported).length,
      templates: templates.length,
      themes: themes.skins.length,
      semanticVars: Object.keys(cssTokens.light).length,
    },
    components,
    tokens: {
      cssVars: cssTokens,
      uiColors: uno.uiColors,
      appleColors: uno.appleColors,
      shortcuts: uno.shortcuts,
      zIndex: Z_LADDER,
      themes,
    },
    templates,
    cli: CLI_SCHEMA,
  };

  const audited = components.map((c) => computeComponentAudit(c, rootAbs));
  const avgScore = audited.length
    ? Math.round((audited.reduce((acc, item) => acc + item.score, 0) / audited.length) * 10) / 10
    : 0;
  const gradeCounts = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  for (const item of audited) gradeCounts[item.grade]++;

  const scores = {
    schemaVersion: 1,
    rubric: '7-dimension machine-measured audit (100 pts max; any Blocking violation caps grade at C)',
    summary: {
      totalComponents: audited.length,
      averageScore: avgScore,
      blockingCount: audited.filter((c) => c.hasBlocking).length,
      grades: gradeCounts,
    },
    components: audited,
  };

  return { manifest, scores };
}

export function renderThemeCss(skin) {
  if (!skin) return '';
  if (skin.id === 'system') {
    return `/* Theme: ${skin.name} (default :root / .dark in assets/ui-tokens.css; no inline overrides required) */\n:root, :host {\n  --ui-accent: ${skin.accent};\n  --ui-accent-hover: ${skin.accentHover};\n  --ui-accent-active: ${skin.accentActive};\n}\n\n.dark, :host(.dark) {\n  --ui-accent: ${skin.darkAccent};\n  --ui-accent-hover: ${skin.darkAccentHover};\n  --ui-accent-active: ${skin.darkAccentActive};\n}\n`;
  }
  const lightLines = Object.entries(skin.vars).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  const darkLines = Object.entries(skin.darkVars).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  return `/* Theme: ${skin.name} (${skin.id}) */\n:root, :host {\n${lightLines}\n}\n\n.dark, :host(.dark) {\n${darkLines}\n}\n`;
}

export function renderLlmsTxt(manifest, scores) {
  const scoreMap = new Map(scores.components.map((s) => [s.name, s]));
  const lines = [
    '# chrome-vue-template UI Design System (llms.txt)',
    '',
    `> Stack: ${manifest.stack.framework} | ${manifest.stack.primitives} | ${manifest.stack.styling}`,
    `> Import primitives from \`${manifest.stack.barrel}\`. Icons use UnoCSS \`i-lucide-*\`.`,
    `> Full reference: \`docs/ui/llms-full.txt\` | Machine manifest: \`docs/ui/ui-manifest.json\``,
    '',
    '## Quick CLI Commands',
    '- `pnpm ui list` / `pnpm ui component <Name>` — inspect exact TS props, emits, slots',
    '- `pnpm ui search <query>` — bilingual zh-CN/en search across components, tokens, themes, templates',
    '- `pnpm ui tokens` / `pnpm ui theme css <id>` — semantic `--ui-*` tokens & theme overrides',
    '- `pnpm ui template [id] --out <path>` — scaffold project-native Vue views',
    '- `pnpm ui doctor` — verify freshness, layer boundaries, and ratchet debt baseline',
    '',
    '## Semantic Tokens & Z-Index Ladder',
    '- Semantic colors (`assets/ui-tokens.css` & `uno.config.ts` `ui.*`): `bg-ui-accent`, `hover:bg-ui-accent-hover`, `bg-ui-accent-soft`, `bg-ui-surface`, `bg-ui-surface-subtle`, `bg-ui-surface-hover`, `text-ui-text`, `text-ui-text-secondary`, `text-ui-text-muted`, `bg-ui-success`, `bg-ui-danger`, `bg-ui-danger-soft`, `bg-ui-switch-off`.',
    '- Do NOT use `/10` opacity modifiers on `var(--ui-*)` tokens; use explicit `color-mix()` tokens (`ui-accent-soft`, `ui-accent-border`, `ui-danger-soft`).',
    '- Z-index ladder: `sticky(20) < header(30) < dock(40) < drawer(50) < cmd(60) < modal(70) < popover(80) < toast(90) < lightbox(100)`.',
    '',
    `## Managed Components (${manifest.components.length})`,
  ];

  for (const c of manifest.components) {
    const s = scoreMap.get(c.name);
    const propSummary = c.props.slice(0, 8).map((p) => `${p.name}${p.required ? '*' : ''}`).join(', ');
    const more = c.props.length > 8 ? ` (+${c.props.length - 8})` : '';
    const emitSummary = c.emits.length ? ` | emits: ${c.emits.map((e) => e.name).join(', ')}` : '';
    lines.push(
      `- **${c.name}** [${c.group}] (${s ? `${s.grade}/${s.score}` : '-'}) — \`${c.path}\` | props: ${propSummary || 'none'}${more}${emitSummary}`,
    );
  }

  lines.push('', `## Project-Native Templates (${manifest.templates.length})`);
  for (const t of manifest.templates) {
    lines.push(`- **${t.id}** — ${t.title} (${t.path})`);
  }

  lines.push('', `## Theme Presets (${manifest.tokens.themes.skins.length})`);
  for (const sk of manifest.tokens.themes.skins) {
    lines.push(`- **${sk.id}** — ${sk.name} (light: \`${sk.accent}\`, dark: \`${sk.darkAccent}\`)`);
  }

  return lines.join('\n') + '\n';
}

export function renderLlmsFullTxt(manifest, scores, rootAbs = DEFAULT_ROOT) {
  const scoreMap = new Map(scores.components.map((s) => [s.name, s]));
  const lines = [
    '# chrome-vue-template UI Design System — Full Reference (llms-full.txt)',
    '',
    `> Generated deterministically from source code via \`vue-component-meta\`. Do not edit manually; run \`pnpm ui build\`.`,
    '',
    '## 1. Architecture & Governance Rules',
    '- Primitives live in `components/ui/` and MUST be exported via `components/ui/index.ts`.',
    '- `components/ui/` MUST NOT import `services/`, `stores/`, `entrypoints/`, or `features/`.',
    '- Reka UI v2 form controls (`Checkbox`, `Switch`, `Select`, `SegmentedControl`, `Slider`) use `v-model`.',
    '- Icons use UnoCSS Lucide classes (`i-lucide-*`).',
    '- Shadow DOM (`entrypoints/content.ts`) shares `:root, :host` tokens from `assets/ui-tokens.css`.',
    '',
    '## 2. Semantic CSS Tokens (`assets/ui-tokens.css`)',
    '### Light (`:root, :host`)',
    ...Object.entries(manifest.tokens.cssVars.light).map(([k, v]) => `- \`${k}\`: \`${v}\``),
    '### Dark (`.dark, :host(.dark)`)',
    ...Object.entries(manifest.tokens.cssVars.dark).map(([k, v]) => `- \`${k}\`: \`${v}\``),
    '### Motion',
    ...Object.entries(manifest.tokens.cssVars.motion).map(([k, v]) => `- \`${k}\`: \`${v}\``),
    '### UnoCSS Shortcuts (`uno.config.ts`)',
    ...manifest.tokens.shortcuts.map((s) => `- \`${s.name}\`: \`${s.classes}\``),
    '### Z-Index Ladder',
    ...manifest.tokens.zIndex.map((z) => `- \`${z.name}\` (${z.value}): ${z.usage}`),
    '',
    '## 3. Theme Presets (`utils/uiTheme.ts`)',
  ];

  for (const sk of manifest.tokens.themes.skins) {
    lines.push(`### ${sk.id} — ${sk.name}`, sk.description, '```css', renderThemeCss(sk).trim(), '```', '');
  }

  lines.push('## 4. Component API Reference');
  for (const c of manifest.components) {
    const s = scoreMap.get(c.name);
    lines.push(`### ${c.name} (${c.group})`, `- Path: \`${c.path}\` | Exported: \`${c.exported}\` | Score: ${s ? `${s.score}/100 (${s.grade})` : 'n/a'} | Refs: ${c.usageCount}`);
    if (c.props.length) {
      lines.push('- **Props**:');
      for (const p of c.props) {
        const def = p.default !== null ? ` = \`${p.default}\`` : '';
        lines.push(`  - \`${p.name}${p.required ? '' : '?'}: ${p.type}\`${def}`);
      }
    }
    if (c.emits.length) {
      lines.push(`- **Emits**: ${c.emits.map((e) => `\`${e.name}\` (${e.type})`).join(', ')}`);
    }
    if (c.slots.length) {
      lines.push(`- **Slots**: ${c.slots.map((sl) => `\`${sl.name}\``).join(', ')}`);
    }
    if (c.exposed.length) {
      lines.push(`- **Exposed**: ${c.exposed.map((ex) => `\`${ex.name}: ${ex.type}\``).join(', ')}`);
    }
    lines.push('');
  }

  lines.push('## 5. Project-Native Templates');
  for (const t of manifest.templates) {
    const raw = readTextIfExists(path.join(rootAbs, t.path)).trim();
    lines.push(`### Template: ${t.id} (\`${t.path}\`)`, '', raw, '');
  }

  return lines.join('\n') + '\n';
}

export function buildArtifacts(rootAbs = DEFAULT_ROOT, { check = false } = {}) {
  const { manifest, scores } = extractManifestAndScores(rootAbs);
  const outDir = path.join(rootAbs, 'docs', 'ui');
  const files = {
    'docs/ui/ui-manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'docs/ui/component-scores.json': JSON.stringify(scores, null, 2) + '\n',
    'docs/ui/llms.txt': renderLlmsTxt(manifest, scores),
    'docs/ui/llms-full.txt': renderLlmsFullTxt(manifest, scores, rootAbs),
  };

  if (check) {
    const drifted = [];
    for (const [rel, expected] of Object.entries(files)) {
      const abs = path.join(rootAbs, rel);
      const actual = readTextIfExists(abs);
      if (actual !== expected) drifted.push(rel);
    }
    return { ok: drifted.length === 0, drifted, manifest, scores };
  }

  fs.mkdirSync(outDir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(rootAbs, rel), content, 'utf8');
  }
  return { ok: true, written: Object.keys(files), manifest, scores };
}

export function loadOrBuildManifest(rootAbs = DEFAULT_ROOT) {
  const p = path.join(rootAbs, 'docs', 'ui', 'ui-manifest.json');
  if (fs.existsSync(p)) {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return extractManifestAndScores(rootAbs).manifest;
}

export function loadOrBuildScores(rootAbs = DEFAULT_ROOT) {
  const p = path.join(rootAbs, 'docs', 'ui', 'component-scores.json');
  if (fs.existsSync(p)) {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return extractManifestAndScores(rootAbs).scores;
}

const zhSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null;

function tokenizeText(text) {
  if (!text) return [];
  const tokens = new Set();
  for (const raw of String(text).toLowerCase().split(/[\s/._:()[\]{},|<>'"`=-]+/)) {
    if (raw) tokens.add(raw);
  }
  if (zhSegmenter) {
    for (const seg of zhSegmenter.segment(String(text))) {
      const w = seg.segment.trim().toLowerCase();
      if (seg.isWordLike && w) tokens.add(w);
    }
  }
  return Array.from(tokens);
}

export function searchArtifacts(manifest, query) {
  const docs = [];
  let seq = 1;

  for (const c of manifest.components) {
    docs.push({
      id: `comp:${seq++}`,
      kind: 'component',
      name: c.name,
      group: c.group,
      path: c.path,
      text: `${c.name} ${c.group} ${c.props.map((p) => `${p.name} ${p.type}`).join(' ')} ${c.emits.map((e) => e.name).join(' ')} ${c.slots.map((s) => s.name).join(' ')}`,
      summary: `${c.group} component (${c.props.length} props, ${c.emits.length} emits)`,
    });
  }

  for (const [k, v] of Object.entries(manifest.tokens.cssVars.light || {})) {
    docs.push({
      id: `token:${seq++}`,
      kind: 'token',
      name: k,
      group: 'css-var',
      path: manifest.tokens.cssVars.file,
      text: `${k} ${v} semantic token color 语义色 令牌`,
      summary: `${k}: ${v}`,
    });
  }

  for (const sc of manifest.tokens.shortcuts || []) {
    docs.push({
      id: `shortcut:${seq++}`,
      kind: 'shortcut',
      name: sc.name,
      group: 'unocss',
      path: 'uno.config.ts',
      text: `${sc.name} ${sc.classes} shortcut 快捷类`,
      summary: sc.classes,
    });
  }

  for (const sk of manifest.tokens.themes?.skins || []) {
    docs.push({
      id: `theme:${seq++}`,
      kind: 'theme',
      name: sk.id,
      group: 'theme',
      path: 'utils/uiTheme.ts',
      text: `${sk.id} ${sk.name} ${sk.description} ${sk.accent} 主题 皮肤`,
      summary: `${sk.name} — ${sk.description}`,
    });
  }

  for (const tpl of manifest.templates || []) {
    docs.push({
      id: `template:${seq++}`,
      kind: 'template',
      name: tpl.id,
      group: 'template',
      path: tpl.path,
      text: `${tpl.id} ${tpl.title} ${tpl.summary} ${(tpl.componentsUsed || []).join(' ')} 模板 骨架`,
      summary: `${tpl.title}${tpl.summary ? ` — ${tpl.summary}` : ''}`,
    });
  }

  const mini = new MiniSearch({
    fields: ['name', 'group', 'text', 'summary'],
    storeFields: ['kind', 'name', 'group', 'path', 'summary'],
    tokenize: tokenizeText,
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      boost: { name: 3, group: 1.5 },
    },
  });
  mini.addAll(docs);

  const hits = mini.search(query).slice(0, 15).map((r) => ({
    kind: r.kind,
    name: r.name,
    group: r.group,
    path: r.path,
    summary: r.summary,
    score: Math.round(r.score * 100) / 100,
  }));

  return { query, count: hits.length, results: hits };
}

export function getDocsTopic(manifest, topic = 'overview') {
  const key = String(topic || 'overview').toLowerCase();
  const topics = {
    overview: {
      topic: 'overview',
      title: 'chrome-vue-template Agent-Ready UI System Overview',
      content: [
        `Stack: ${manifest.stack.framework} | ${manifest.stack.primitives} | ${manifest.stack.styling}.`,
        `Managed primitives: ${manifest.counts.components} (${manifest.counts.exported} barrel-exported from @/components/ui).`,
        `Templates: ${manifest.counts.templates} | Themes: ${manifest.counts.themes} | Semantic CSS vars: ${manifest.counts.semanticVars}.`,
        'Available topics: overview, tokens, themes, z-index, motion, a11y, rules, templates, cli.',
      ].join('\n'),
    },
    tokens: {
      topic: 'tokens',
      title: 'Semantic CSS Tokens & UnoCSS Mapping',
      content: [
        'Source of truth: assets/ui-tokens.css (:root, :host & .dark, :host(.dark)) + uno.config.ts (theme.colors.ui).',
        'Use bg-ui-accent, bg-ui-surface, text-ui-text, bg-ui-danger-soft instead of hardcoded #hex.',
        'Never apply UnoCSS /10 opacity modifiers to var(--ui-*) colors; use explicit color-mix() tokens (ui-accent-soft, ui-accent-border, ui-danger-soft).',
      ].join('\n'),
    },
    themes: {
      topic: 'themes',
      title: 'Theme Presets & Runtime Skin Switching',
      content: [
        'Presets defined in utils/uiTheme.ts: ' + manifest.tokens.themes.skins.map((s) => `${s.id} (${s.name})`).join(', ') + '.',
        'Call applyUiSkin(skinId, isDark) to sync --ui-* onto document.documentElement so Teleport modals and color-mix() tokens stay synchronized.',
        'Switching back to "system" removes inline overrides to restore default :root / .dark Apple Blue values.',
      ].join('\n'),
    },
    'z-index': {
      topic: 'z-index',
      title: 'Z-Index Ladder',
      content: manifest.tokens.zIndex.map((z) => `- ${z.name} (${z.value}): ${z.usage}`).join('\n'),
    },
    motion: {
      topic: 'motion',
      title: 'Motion & Micro-Interaction Tokens',
      content: Object.entries(manifest.tokens.cssVars.motion).map(([k, v]) => `- ${k}: ${v}`).join('\n'),
    },
    a11y: {
      topic: 'a11y',
      title: 'Accessibility & Headless Primitive Guidelines',
      content: [
        '- Prefer Reka UI v2 wrappers from @/components/ui (DialogContent, Select, DropdownMenu, Popover, Tooltip, Switch, Checkbox, RadioGroup).',
        '- Bind Checkbox, Switch, Select, SegmentedControl, Slider with v-model.',
        '- Every icon-only button requires aria-label and visible focus-visible styles.',
        '- Content script ShadowRoot UI mounts attachEventShield() to isolate host keyboard shortcuts.',
      ].join('\n'),
    },
    rules: {
      topic: 'rules',
      title: 'Architecture & Static Governance Gates',
      content: [
        '- components/ui/ MUST NOT import services/, stores/, entrypoints/, or features/ (enforced by dependency-cruiser + ast-grep).',
        '- Avoid out-of-ladder z-[N] in views (ast-grep warning + doctor ratchet).',
        '- Zero hardcoded #hex in components/ui/ (enforced by docs/ui/baseline.json).',
        '- Run `bash scripts/harness-check.sh` before shipping UI changes.',
      ].join('\n'),
    },
    templates: {
      topic: 'templates',
      title: 'Project-Native Vue Templates',
      content: manifest.templates.map((t) => `- ${t.id}: ${t.title} (${t.path})`).join('\n'),
    },
    cli: {
      topic: 'cli',
      title: 'UI CLI Commands',
      content: CLI_SCHEMA.commands.map((c) => `- pnpm ui ${c.name}: ${c.description}`).join('\n'),
    },
  };
  return topics[key] || null;
}

function buildManagedBlock() {
  return [
    MANAGED_START,
    '## Agent-Ready UI System（由 `pnpm ui init` 托管，勿手动破坏标记）',
    '- **真实技术栈**：WXT (MV3) + Vue 3 + TypeScript + Reka UI v2 + UnoCSS (`@iconify-json/lucide`)。所有基础原语位于 `components/ui/`，统一从 `@/components/ui` 导入。',
    '- **写 UI 前必查**（禁止凭记忆编造 props）：',
    '  - 查组件：`pnpm ui list` / `pnpm ui component <Name>` / `pnpm ui search <关键词>`',
    '  - 查令牌与主题：`pnpm ui tokens` / `pnpm ui theme css <id>` / `pnpm ui docs <topic>`',
    '  - 脚手架模板：`pnpm ui template` / `pnpm ui template <id> --out <path>`（含 `popup-quick-panel`、`options-settings`、`sidepanel-workspace`、`ai-chat-panel`、`data-table-view`）',
    '- **语义令牌红线**：`components/ui/` 内禁止硬编码 `#hex`（统一使用 `assets/ui-tokens.css` 的 `--ui-*` 与 UnoCSS `ui-*` 色板）；禁止对 `var(--ui-*)` 使用 `/10` 透明度修饰符（改用 `ui-accent-soft` / `ui-danger-soft` 等显式 `color-mix()` 变量）；层级遵守 `sticky(20) < header(30) < dock(40) < drawer(50) < cmd(60) < modal(70) < popover(80) < toast(90) < lightbox(100)`。',
    '- **门禁与 MCP**：改动 UI 或组件 API 后执行 `pnpm ui build && bash scripts/harness-check.sh`；MCP 服务已注册为 `chrome-vue-ui`（`scripts/ui-mcp.mjs`，配置文件 `.pi/mcp.json`）。',
    MANAGED_END,
  ].join('\n');
}

function buildProjectSkillContent() {
  return [
    '---',
    'name: chrome-vue-ui',
    'description: >-',
    '  Project-specific UI design system skill for chrome-vue-template (WXT + Vue 3 + Reka UI v2 + UnoCSS).',
    '  Use before building or modifying any popup, options, sidepanel, chat, reader, or content-script UI.',
    '---',
    '',
    '# chrome-vue-template UI System Skill',
    '',
    '## Before Writing UI Code',
    '1. Query exact component props/emits/slots via `pnpm ui component <Name>` or MCP tool `get_ui_component` (never guess APIs).',
    '2. Search tokens, shortcuts, themes, and templates via `pnpm ui search <query>` or `search_ui_docs`.',
    '3. Scaffold common extension surfaces with `pnpm ui template <id> --out <path>`:',
    '   - `popup-quick-panel` — Compact 360px popup quick controls & status card',
    '   - `options-settings` — Full-page settings & provider configuration layout',
    '   - `sidepanel-workspace` — Narrow sidepanel workspace with tabs & quick actions',
    '   - `ai-chat-panel` — Streaming AI chat surface with MarkdownViewer & model selector',
    '   - `data-table-view` — Sortable/paginated table view using `Table*` + `Pagination`',
    '',
    '## Hard Rules',
    '- Import primitives from `@/components/ui`; icons from UnoCSS `i-lucide-*`.',
    '- Use semantic `ui-*` colors (`bg-ui-accent`, `bg-ui-surface`, `text-ui-text`, `bg-ui-danger-soft`) rather than hardcoded `#hex`.',
    '- Never use `/10` opacity modifiers on CSS variable colors (`var(--ui-*)`).',
    '- Respect z-index ladder (`20..100`); never write `z-[9999]` in extension pages.',
    '- `components/ui/` must remain pure primitives with zero imports from `services/`, `stores/`, `entrypoints/`, or `features/`.',
    '',
    '## Verification',
    '```bash',
    'pnpm ui build && bash scripts/harness-check.sh',
    '```',
    '',
  ].join('\n');
}

function upsertManagedFile(filePath, title, block) {
  const exists = fs.existsSync(filePath);
  if (!exists) {
    const content = `# ${title}\n\n${block}\n`;
    fs.writeFileSync(filePath, content, 'utf8');
    return 'created';
  }
  const current = fs.readFileSync(filePath, 'utf8');
  const startIdx = current.indexOf(MANAGED_START);
  const endIdx = current.indexOf(MANAGED_END);
  let next;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    next = current.slice(0, startIdx) + block + current.slice(endIdx + MANAGED_END.length);
  } else {
    next = current.trimEnd() + '\n\n' + block + '\n';
  }
  if (next === current) return 'unchanged';
  fs.writeFileSync(filePath, next, 'utf8');
  return 'updated';
}

export function runInit(rootAbs = DEFAULT_ROOT) {
  const block = buildManagedBlock();
  const targets = [
    { rel: 'AGENTS.md', title: 'AGENTS' },
    { rel: 'CLAUDE.md', title: 'CLAUDE' },
    { rel: 'GEMINI.md', title: 'GEMINI' },
  ];
  const results = targets.map(({ rel, title }) => ({
    file: rel,
    status: upsertManagedFile(path.join(rootAbs, rel), title, block),
  }));

  const skillRel = '.agents/skills/chrome-vue-ui/SKILL.md';
  const skillAbs = path.join(rootAbs, skillRel);
  const skillContent = buildProjectSkillContent();
  let skillStatus = 'unchanged';
  if (!fs.existsSync(skillAbs)) {
    fs.mkdirSync(path.dirname(skillAbs), { recursive: true });
    fs.writeFileSync(skillAbs, skillContent, 'utf8');
    skillStatus = 'created';
  } else if (fs.readFileSync(skillAbs, 'utf8') !== skillContent) {
    fs.writeFileSync(skillAbs, skillContent, 'utf8');
    skillStatus = 'updated';
  }
  results.push({ file: skillRel, status: skillStatus });

  return { ok: true, results };
}

export function runDoctor(rootAbs = DEFAULT_ROOT, { updateBaseline = false } = {}) {
  const checks = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({
    name: 'node-version',
    ok: nodeMajor >= 20,
    detail: `Node ${process.versions.node} (requires >= 20)`,
  });

  // Artifact freshness
  const buildCheck = buildArtifacts(rootAbs, { check: true });
  checks.push({
    name: 'artifacts-freshness',
    ok: buildCheck.ok,
    detail: buildCheck.ok ? 'All docs/ui/* artifacts match source' : `Drifted: ${buildCheck.drifted.join(', ')}`,
  });

  // Managed instruction blocks & MCP & Skill
  const requiredFiles = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.agents/skills/chrome-vue-ui/SKILL.md',
    'scripts/ui-mcp.mjs',
    '.pi/mcp.json',
  ];
  const missingFiles = requiredFiles.filter((rel) => !fs.existsSync(path.join(rootAbs, rel)));
  const missingManaged = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'].filter((rel) => {
    const content = readTextIfExists(path.join(rootAbs, rel));
    return !content.includes(MANAGED_START) || !content.includes(MANAGED_END);
  });
  checks.push({
    name: 'agent-scaffolding',
    ok: missingFiles.length === 0 && missingManaged.length === 0,
    detail:
      missingFiles.length === 0 && missingManaged.length === 0
        ? 'Managed instruction blocks, project SKILL.md, and MCP config present'
        : `Missing files: [${missingFiles.join(', ')}]; missing UI_SYSTEM block: [${missingManaged.join(', ')}]`,
  });

  // Layer boundary & barrel exports
  const unexported = buildCheck.manifest.components.filter((c) => !c.exported).map((c) => c.name);
  const blockingAudits = buildCheck.scores.components.filter((c) => c.hasBlocking).map((c) => c.name);
  checks.push({
    name: 'primitives-hygiene',
    ok: unexported.length === 0 && blockingAudits.length === 0,
    detail:
      unexported.length === 0 && blockingAudits.length === 0
        ? `All ${buildCheck.manifest.components.length} UI primitives exported with 0 blocking audit violations`
        : `Unexported: [${unexported.join(', ')}]; blocking audits: [${blockingAudits.join(', ')}]`,
  });

  // Ratchet baseline
  const metrics = scanCodebaseMetrics(rootAbs);
  const currentRatchet = {
    rawButtons: metrics.rawButtons,
    rawInputs: metrics.rawInputs,
    hexColorsUi: metrics.hexColorsUi,
    hexColorsAll: metrics.hexColorsAll,
    arbitraryZOutOfLadder: metrics.arbitraryZOutOfLadder,
  };
  const baselineRel = 'docs/ui/baseline.json';
  const baselineAbs = path.join(rootAbs, baselineRel);

  if (updateBaseline || !fs.existsSync(baselineAbs)) {
    fs.mkdirSync(path.dirname(baselineAbs), { recursive: true });
    fs.writeFileSync(
      baselineAbs,
      JSON.stringify(
        {
          schemaVersion: 1,
          note: 'Ratchet upper bounds — metrics may decrease but must not regress above baseline. Run `pnpm ui doctor --update-baseline` after paying down debt.',
          limits: currentRatchet,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
  }

  const baseline = JSON.parse(fs.readFileSync(baselineAbs, 'utf8'));
  const limits = baseline.limits || {};
  const regressions = [];
  const improvements = [];
  for (const [key, val] of Object.entries(currentRatchet)) {
    const limit = typeof limits[key] === 'number' ? limits[key] : Infinity;
    if (val > limit) regressions.push(`${key}: ${val} > limit ${limit}`);
    else if (val < limit) improvements.push(`${key}: ${val} < limit ${limit}`);
  }
  checks.push({
    name: 'ratchet-baseline',
    ok: regressions.length === 0,
    detail:
      regressions.length === 0
        ? `Within baseline (${Object.entries(currentRatchet).map(([k, v]) => `${k}=${v}`).join(', ')})` +
          (improvements.length ? ` | Can tighten: ${improvements.join(', ')}` : '')
        : `Regressions: ${regressions.join('; ')}`,
  });

  const ok = checks.every((c) => c.ok);
  return { ok, checks, metrics: currentRatchet, baseline: limits };
}

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--') && ['group', 'out'].includes(key)) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

export function runCli(argv = process.argv.slice(2), rootAbs = DEFAULT_ROOT) {
  const { positionals, flags } = parseFlags(argv);
  const cmd = positionals[0] || 'help';
  const asJson = Boolean(flags.json);

  const output = (data, humanText) => {
    if (asJson) console.log(JSON.stringify(data, null, 2));
    else console.log(humanText ?? JSON.stringify(data, null, 2));
  };

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    output(
      CLI_SCHEMA,
      [
        'chrome-vue-template UI CLI (pnpm ui <command>)',
        '',
        ...CLI_SCHEMA.commands.map((c) => `  ${c.name.padEnd(32)} ${c.description}`),
      ].join('\n'),
    );
    return 0;
  }

  if (cmd === 'init') {
    const res = runInit(rootAbs);
    output(
      res,
      res.results.map((r) => `[${r.status}] ${r.file}`).join('\n'),
    );
    return 0;
  }

  if (cmd === 'build') {
    const check = Boolean(flags.check);
    const res = buildArtifacts(rootAbs, { check });
    if (check) {
      output(
        { ok: res.ok, drifted: res.drifted },
        res.ok ? 'OK: All docs/ui/* artifacts are up to date.' : `DRIFTED: ${res.drifted.join(', ')}`,
      );
      return res.ok ? 0 : 1;
    }
    output(
      { ok: true, written: res.written, components: res.manifest.counts.components },
      `Generated ${res.written.length} artifacts (${res.manifest.counts.components} components):\n` +
        res.written.map((f) => `  - ${f}`).join('\n'),
    );
    return 0;
  }

  if (cmd === 'manifest') {
    const manifest = loadOrBuildManifest(rootAbs);
    console.log(JSON.stringify(manifest, null, 2));
    return 0;
  }

  if (cmd === 'list') {
    const manifest = loadOrBuildManifest(rootAbs);
    const scores = loadOrBuildScores(rootAbs);
    const scoreMap = new Map(scores.components.map((s) => [s.name, s]));
    const rows = manifest.components
      .filter((c) => !flags.group || c.group === flags.group)
      .map((c) => ({
        name: c.name,
        group: c.group,
        path: c.path,
        exported: c.exported,
        props: c.props.length,
        emits: c.emits.length,
        usage: c.usageCount,
        score: scoreMap.get(c.name)?.score ?? null,
        grade: scoreMap.get(c.name)?.grade ?? null,
      }));
    output(
      rows,
      rows
        .map((r) => `${r.name.padEnd(20)} [${r.group.padEnd(10)}] props:${String(r.props).padStart(2)} refs:${String(r.usage).padStart(2)} grade:${r.grade ?? '-'}(${r.score ?? '-'})`)
        .join('\n'),
    );
    return 0;
  }

  if (cmd === 'component') {
    const target = positionals[1];
    if (!target) {
      console.error('Usage: pnpm ui component <Name>');
      return 1;
    }
    const manifest = loadOrBuildManifest(rootAbs);
    const comp = manifest.components.find((c) => c.name.toLowerCase() === target.toLowerCase());
    if (!comp) {
      console.error(`Component not found: ${target}`);
      return 1;
    }
    const scores = loadOrBuildScores(rootAbs);
    const audit = scores.components.find((s) => s.name === comp.name) || null;
    const payload = { ...comp, audit };
    const human = [
      `# ${comp.name} [${comp.group}]`,
      `Path: ${comp.path} | Exported: ${comp.exported} | Refs: ${comp.usageCount} | Audit: ${audit ? `${audit.grade} (${audit.score}/100)` : 'n/a'}`,
      '',
      `Props (${comp.props.length}):`,
      ...(comp.props.length ? comp.props.map((p) => `  - ${p.name}${p.required ? '' : '?'}: ${p.type}${p.default !== null ? ` = ${p.default}` : ''}`) : ['  (none)']),
      `Emits (${comp.emits.length}):`,
      ...(comp.emits.length ? comp.emits.map((e) => `  - ${e.name}: ${e.type}`) : ['  (none)']),
      `Slots (${comp.slots.length}):`,
      ...(comp.slots.length ? comp.slots.map((s) => `  - ${s.name}`) : ['  (none)']),
    ].join('\n');
    output(payload, human);
    return 0;
  }

  if (cmd === 'search') {
    const query = positionals.slice(1).join(' ').trim();
    if (!query) {
      console.error('Usage: pnpm ui search <query>');
      return 1;
    }
    const manifest = loadOrBuildManifest(rootAbs);
    const res = searchArtifacts(manifest, query);
    output(
      res,
      res.count === 0
        ? `No matches for "${query}".`
        : res.results.map((r) => `[${r.kind}] ${r.name} (${r.path}) — ${r.summary}`).join('\n'),
    );
    return 0;
  }

  if (cmd === 'docs') {
    const topic = positionals[1] || 'overview';
    const manifest = loadOrBuildManifest(rootAbs);
    const doc = getDocsTopic(manifest, topic);
    if (!doc) {
      console.error(`Unknown topic: ${topic}`);
      return 1;
    }
    output(doc, `# ${doc.title}\n\n${doc.content}`);
    return 0;
  }

  if (cmd === 'tokens') {
    const manifest = loadOrBuildManifest(rootAbs);
    output(
      manifest.tokens,
      [
        `Semantic CSS Vars (${Object.keys(manifest.tokens.cssVars.light).length} light / ${Object.keys(manifest.tokens.cssVars.dark).length} dark):`,
        ...Object.entries(manifest.tokens.cssVars.light).map(([k, v]) => `  ${k}: ${v}`),
        '',
        `UnoCSS Shortcuts (${manifest.tokens.shortcuts.length}):`,
        ...manifest.tokens.shortcuts.map((s) => `  ${s.name}`),
        '',
        'Z-Index Ladder:',
        '  ' + manifest.tokens.zIndex.map((z) => `${z.name}(${z.value})`).join(' < '),
      ].join('\n'),
    );
    return 0;
  }

  if (cmd === 'theme') {
    const manifest = loadOrBuildManifest(rootAbs);
    const skins = manifest.tokens.themes.skins;
    const sub = positionals[1] || 'list';
    if (sub === 'list') {
      output(skins, skins.map((s) => `${s.id.padEnd(10)} ${s.name} — ${s.description}`).join('\n'));
      return 0;
    }
    const id = positionals[2];
    const skin = skins.find((s) => s.id === id);
    if (!skin) {
      console.error(`Theme not found: ${id || '(missing id)'}`);
      return 1;
    }
    if (sub === 'css') {
      const css = renderThemeCss(skin);
      output({ id: skin.id, css }, css.trimEnd());
      return 0;
    }
    if (sub === 'show') {
      output(skin);
      return 0;
    }
    console.error(`Unknown theme action: ${sub}. Use list | show <id> | css <id>.`);
    return 1;
  }

  if (cmd === 'template') {
    const manifest = loadOrBuildManifest(rootAbs);
    const id = positionals[1];
    if (!id) {
      output(
        manifest.templates,
        manifest.templates.map((t) => `${t.id.padEnd(22)} ${t.title} (${t.path})`).join('\n'),
      );
      return 0;
    }
    const found = manifest.templates.find((t) => t.id === id);
    if (!found) {
      console.error(`Template not found: ${id}`);
      return 1;
    }
    const md = fs.readFileSync(path.join(rootAbs, found.path), 'utf8');
    if (flags.out) {
      const targetAbs = path.resolve(rootAbs, String(flags.out));
      if (fs.existsSync(targetAbs) && !flags.force) {
        console.error(`Refusing to overwrite existing file without --force: ${flags.out}`);
        return 1;
      }
      const code = extractCodeBlock(md, 'vue') ?? md;
      fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
      fs.writeFileSync(targetAbs, code.trimEnd() + '\n', 'utf8');
      output({ ok: true, id: found.id, out: toPosix(path.relative(rootAbs, targetAbs)) }, `Scaffolded template "${found.id}" -> ${flags.out}`);
      return 0;
    }
    output({ ...found, content: md }, md.trimEnd());
    return 0;
  }

  if (cmd === 'audit') {
    const { scores } = extractManifestAndScores(rootAbs);
    if (flags.write) {
      const outAbs = path.join(rootAbs, 'docs', 'ui', 'component-scores.json');
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, JSON.stringify(scores, null, 2) + '\n', 'utf8');
    }
    output(
      scores,
      [
        `Audit Summary: ${scores.summary.totalComponents} components | Avg ${scores.summary.averageScore}/100 | Blocking: ${scores.summary.blockingCount}`,
        `Grades: A=${scores.summary.grades.A} B=${scores.summary.grades.B} C=${scores.summary.grades.C} D=${scores.summary.grades.D} F=${scores.summary.grades.F}`,
        '',
        ...scores.components.map(
          (c) => `  ${c.grade} (${String(c.score).padStart(3)}) ${c.name.padEnd(20)} ${c.findings.length ? c.findings.join('; ') : 'clean'}`,
        ),
      ].join('\n'),
    );
    return 0;
  }

  if (cmd === 'doctor') {
    const res = runDoctor(rootAbs, { updateBaseline: Boolean(flags['update-baseline']) });
    output(
      res,
      res.checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'} [${c.name}] ${c.detail}`).join('\n'),
    );
    return res.ok ? 0 : 1;
  }

  console.error(`Unknown command: ${cmd}. Run \`pnpm ui help\`.`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = runCli(process.argv.slice(2), DEFAULT_ROOT);
}
