#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP Server for chrome-vue-template UI design system.
 * Reuses ./ui-cli.mjs as single source of truth — zero duplicated logic.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import {
  CLI_SCHEMA,
  DEFAULT_ROOT,
  getDocsTopic,
  loadOrBuildManifest,
  loadOrBuildScores,
  renderThemeCss,
  searchArtifacts,
} from './ui-cli.mjs';

const SERVER_NAME = 'chrome-vue-ui';
const SERVER_VERSION = '1.0.0';

export const MCP_TOOLS = [
  {
    name: 'search_ui_docs',
    description: 'Search UI components, props, semantic tokens, shortcuts, themes, and page templates (supports zh-CN and English).',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Search keyword' } },
      required: ['query'],
    },
  },
  {
    name: 'get_ui_component',
    description: 'Get exact extracted props, emits, slots, exposed members, usage count, and audit score for a component.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Component name' } },
      required: ['name'],
    },
  },
  {
    name: 'list_ui_components',
    description: 'List all managed UI components with score grades and reference counts.',
    inputSchema: {
      type: 'object',
      properties: { group: { type: 'string', description: 'Optional component group filter' } },
    },
  },
  {
    name: 'get_ui_tokens',
    description: 'Get semantic CSS vars, palette colors, shortcuts, motion vars, z-index ladder, and themes.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_ui_theme',
    description: 'List themes or inspect one theme as JSON or CSS override variables.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional theme id' },
        format: { type: 'string', enum: ['json', 'css'], description: 'Return JSON metadata or CSS block' },
      },
    },
  },
  {
    name: 'get_ui_template',
    description: 'List page/section templates or retrieve the full markdown skeleton for a template id.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Optional template id' } },
    },
  },
  {
    name: 'get_ui_docs',
    description: 'Read design system topic documentation (overview, tokens, themes, z-index, motion, a11y, rules, templates, cli).',
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string', description: 'Topic name; defaults to overview' } },
    },
  },
  {
    name: 'get_ui_audit',
    description: 'Get machine-measured component quality audit scores and findings.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_cli_commands',
    description: 'Get machine-readable schema for all UI CLI commands.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function asTextResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function callMcpTool(name, args = {}, rootAbs = DEFAULT_ROOT) {
  const manifest = loadOrBuildManifest(rootAbs);

  if (name === 'search_ui_docs') {
    if (!args.query || typeof args.query !== 'string') return asTextResult('Missing required string argument: query', true);
    return asTextResult(searchArtifacts(manifest, args.query));
  }
  if (name === 'get_ui_component') {
    if (!args.name || typeof args.name !== 'string') return asTextResult('Missing required string argument: name', true);
    const comp = manifest.components.find((c) => c.name.toLowerCase() === args.name.toLowerCase());
    if (!comp) return asTextResult(`Component not found: ${args.name}`, true);
    const scores = loadOrBuildScores(rootAbs);
    const audit = scores.components.find((s) => s.name === comp.name) || null;
    return asTextResult({ ...comp, audit });
  }
  if (name === 'list_ui_components') {
    const scores = loadOrBuildScores(rootAbs);
    const scoreMap = new Map(scores.components.map((s) => [s.name, s]));
    return asTextResult(
      manifest.components
        .filter((c) => !args.group || c.group === args.group)
        .map((c) => ({
          name: c.name,
          group: c.group,
          path: c.path,
          exported: c.exported,
          propsCount: c.props.length,
          usageCount: c.usageCount,
          score: scoreMap.get(c.name)?.score ?? null,
          grade: scoreMap.get(c.name)?.grade ?? null,
        })),
    );
  }
  if (name === 'get_ui_tokens') return asTextResult(manifest.tokens);
  if (name === 'get_ui_theme') {
    const skins = manifest.tokens.themes?.skins || [];
    if (!args.id) return asTextResult(skins);
    const skin = skins.find((s) => s.id === args.id);
    if (!skin) return asTextResult(`Theme not found: ${args.id}`, true);
    return asTextResult(args.format === 'css' ? renderThemeCss(skin) : skin);
  }
  if (name === 'get_ui_template') {
    if (!args.id) return asTextResult(manifest.templates);
    const found = manifest.templates.find((t) => t.id === args.id);
    if (!found) return asTextResult(`Template not found: ${args.id}`, true);
    return asTextResult({ ...found, content: fs.readFileSync(path.join(rootAbs, found.path), 'utf8') });
  }
  if (name === 'get_ui_docs') {
    const doc = getDocsTopic(manifest, args.topic || 'overview');
    if (!doc) return asTextResult(`Unknown docs topic: ${args.topic}`, true);
    return asTextResult(doc);
  }
  if (name === 'get_ui_audit') return asTextResult(loadOrBuildScores(rootAbs));
  if (name === 'get_cli_commands') return asTextResult(CLI_SCHEMA);
  return asTextResult(`Unknown tool: ${name}`, true);
}

export function handleJsonRpc(msg, rootAbs = DEFAULT_ROOT) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  const { id, method, params } = msg;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      },
    };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  if (method === 'tools/call') {
    try {
      return { jsonrpc: '2.0', id, result: callMcpTool(params?.name, params?.arguments || {}, rootAbs) };
    } catch (err) {
      return { jsonrpc: '2.0', id, result: asTextResult(err instanceof Error ? err.message : String(err), true) };
    }
  }
  if (!hasId) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      return;
    }
    const resp = handleJsonRpc(msg, DEFAULT_ROOT);
    if (resp) process.stdout.write(JSON.stringify(resp) + '\n');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startStdioServer();
}
