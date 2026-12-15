import type {
  AitmsFetchProgress,
  AitmsFlatModule,
  AitmsModuleNode,
  AitmsTestCase,
} from './types';

export interface AitmsPageContext {
  projectId: string;
  projectName: string;
  assetVersionId: string | null;
}

export function readAitmsPageContext(): AitmsPageContext {
  const projectId = sessionStorage.getItem('project_id') || '';
  const projectName = sessionStorage.getItem('project_name') || 'AITMS 项目';
  const assetVersionId = localStorage.getItem('assetVersionId');
  return { projectId, projectName, assetVersionId };
}

export function collectDescendantNodeIds(
  node: AitmsModuleNode,
  includeSubmodules = true,
): string[] {
  const ids: string[] = [];
  if (node.id !== undefined && node.id !== null && String(node.id) !== '-1') {
    ids.push(String(node.id));
  }
  if (includeSubmodules && Array.isArray(node.children)) {
    for (const child of node.children) {
      ids.push(...collectDescendantNodeIds(child, true));
    }
  }
  return ids;
}

export function flattenModuleTree(nodes: AitmsModuleNode[]): AitmsFlatModule[] {
  const result: AitmsFlatModule[] = [];
  let totalCases = 0;

  function walk(node: AitmsModuleNode, parentPath: string, depth: number) {
    const id = String(node.id);
    const name = node.name || node.label || '未命名模块';
    const path = node.path || (parentPath ? `${parentPath}/${name}` : `/${name}`);
    const descendantIds = collectDescendantNodeIds(node, true);
    const caseNum = typeof node.caseNum === 'number' ? node.caseNum : 0;

    result.push({
      id,
      name,
      path,
      level: depth,
      caseNum,
      descendantIds,
      isAll: id === '-1',
    });

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child, path, depth + 1);
      }
    }
  }

  for (const root of nodes) {
    totalCases += typeof root.caseNum === 'number' ? root.caseNum : 0;
    walk(root, '', 1);
  }

  return [
    {
      id: '-1',
      name: '全部用例',
      path: '/全部用例',
      level: 0,
      caseNum: totalCases,
      descendantIds: [],
      isAll: true,
    },
    ...result,
  ];
}

export async function fetchAitmsModuleTree(
  ctx: AitmsPageContext = readAitmsPageContext(),
  signal?: AbortSignal,
): Promise<AitmsModuleNode[]> {
  if (!ctx.projectId) {
    throw new Error('未获取到当前项目 ID，请先在 AITMS 页面加载完成后重试');
  }

  const body: Record<string, unknown> = {};
  if (ctx.assetVersionId) {
    body.assetVersionId = ctx.assetVersionId;
  }

  const res = await fetch(`/api/case/node/list/${encodeURIComponent(ctx.projectId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    credentials: 'include',
    signal,
  });

  if (!res.ok) {
    throw new Error(`获取模块树失败（HTTP ${res.status}）`);
  }

  const json = (await res.json()) as {
    success?: boolean;
    message?: string;
    data?: AitmsModuleNode[];
  };

  if (!json?.success || !Array.isArray(json.data)) {
    throw new Error(json?.message || '获取模块树失败');
  }

  return json.data;
}

export async function fetchAitmsModuleCases(params: {
  nodeIds: string[];
  ctx?: AitmsPageContext;
  pageSize?: number;
  signal?: AbortSignal;
  onProgress?: (progress: AitmsFetchProgress) => void;
}): Promise<AitmsTestCase[]> {
  const ctx = params.ctx ?? readAitmsPageContext();
  if (!ctx.projectId) {
    throw new Error('未获取到当前项目 ID，请刷新页面后重试');
  }

  const pageSize = params.pageSize ?? 100;
  const baseBody: Record<string, unknown> = {
    projectId: ctx.projectId,
  };
  if (ctx.assetVersionId) {
    baseBody.assetVersionId = ctx.assetVersionId;
  }
  if (params.nodeIds.length > 0) {
    baseBody.nodeIds = params.nodeIds;
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const fetchPage = async (page: number) => {
    const res = await fetch(`/api/test/case/list/${page}/${pageSize}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(baseBody),
      credentials: 'include',
      signal: params.signal,
    });
    if (!res.ok) {
      throw new Error(`拉取第 ${page} 页用例失败（HTTP ${res.status}）`);
    }
    const json = (await res.json()) as {
      success?: boolean;
      message?: string;
      data?: {
        itemCount?: number;
        pageCount?: number;
        listObject?: AitmsTestCase[];
      };
    };
    if (!json?.success || !json.data) {
      throw new Error(json?.message || `拉取第 ${page} 页用例失败`);
    }
    return json.data;
  };

  const first = await fetchPage(1);
  const total = first.itemCount ?? first.listObject?.length ?? 0;
  const totalPages = Math.max(1, first.pageCount ?? Math.ceil(total / pageSize));
  const seen = new Set<string>();
  const collected: AitmsTestCase[] = [];

  const appendItems = (items?: AitmsTestCase[]) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      collected.push(item);
    }
  };

  appendItems(first.listObject);
  params.onProgress?.({
    loaded: collected.length,
    total,
    page: 1,
    totalPages,
  });

  // Sequential or small-batch concurrent paging (concurrency = 3) for speed without overloading backend
  const remainingPages: number[] = [];
  for (let p = 2; p <= totalPages; p++) {
    remainingPages.push(p);
  }

  const CONCURRENCY = 3;
  for (let i = 0; i < remainingPages.length; i += CONCURRENCY) {
    if (params.signal?.aborted) {
      throw new DOMException('已取消导出', 'AbortError');
    }
    const batch = remainingPages.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((p) => fetchPage(p)));
    results.forEach((data, idx) => {
      appendItems(data.listObject);
      params.onProgress?.({
        loaded: collected.length,
        total,
        page: batch[idx] ?? totalPages,
        totalPages,
      });
    });
  }

  return collected;
}
