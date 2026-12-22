import Dexie from 'dexie';

import { db, toCloneableRaw, type StoredQoderHistory } from '@/services/db';
import type { QoderUsageHistoryItem } from '@/types/qoder';

const RETENTION_DAYS = 90;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface QoderHistoryStats {
  count: number;
  oldestMs: number;
  newestMs: number;
}

/**
 * 增量写入 Qoder 调用明细至本地 IndexedDB（按 business_id 去重），
 * 并静默清理 90 天前的过期记录。
 */
export async function upsertQoderHistories(
  userId: string,
  items: QoderUsageHistoryItem[],
): Promise<number> {
  if (!userId || !Array.isArray(items) || items.length === 0) {
    return 0;
  }

  try {
    const deduped = new Map<string, StoredQoderHistory>();
    for (const item of items) {
      if (!item?.business_id) continue;
      const timestamp = item.begin_at || item.time || Date.now();
      deduped.set(
        item.business_id,
        toCloneableRaw({
          ...item,
          userId,
          timestamp,
        }),
      );
    }

    const records = Array.from(deduped.values());
    if (records.length === 0) {
      return 0;
    }

    await db.qoderHistories.bulkPut(records);

    // 静默清理 90 天前的旧记录，避免清理异常影响写入返回值
    const cutoffMs = Date.now() - RETENTION_MS;
    await db.qoderHistories.where('timestamp').below(cutoffMs).delete().catch(() => {});

    return records.length;
  } catch {
    return 0;
  }
}

/**
 * 利用 [userId+timestamp] 复合索引按时间范围查询归档明细，按 timestamp 降序返回。
 */
export async function queryQoderHistories(
  userId: string,
  startMs: number,
  endMs: number,
): Promise<QoderUsageHistoryItem[]> {
  if (!userId || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return [];
  }

  try {
    return await db.qoderHistories
      .where('[userId+timestamp]')
      .between([userId, startMs], [userId, endMs], true, true)
      .reverse()
      .toArray();
  } catch {
    return [];
  }
}

/**
 * 获取指定账号本地已归档的明细条数与时间跨度。
 */
export async function getQoderHistoryStats(userId: string): Promise<QoderHistoryStats> {
  const empty: QoderHistoryStats = { count: 0, oldestMs: 0, newestMs: 0 };
  if (!userId) {
    return empty;
  }

  try {
    const range = db.qoderHistories
      .where('[userId+timestamp]')
      .between([userId, Dexie.minKey], [userId, Dexie.maxKey]);

    const count = await range.count();
    if (count === 0) {
      return empty;
    }

    const [oldest, newest] = await Promise.all([
      db.qoderHistories
        .where('[userId+timestamp]')
        .between([userId, Dexie.minKey], [userId, Dexie.maxKey])
        .first(),
      db.qoderHistories
        .where('[userId+timestamp]')
        .between([userId, Dexie.minKey], [userId, Dexie.maxKey])
        .reverse()
        .first(),
    ]);

    return {
      count,
      oldestMs: oldest?.timestamp ?? 0,
      newestMs: newest?.timestamp ?? 0,
    };
  } catch {
    return empty;
  }
}
