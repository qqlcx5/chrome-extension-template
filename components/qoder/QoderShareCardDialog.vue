<script lang="ts" setup>
import { nextTick, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Button, DialogClose, DialogContent, DialogDescription, DialogRoot, DialogTitle } from '@/components/ui';
import { formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderDashboardData } from '@/types/qoder';

const props = defineProps<{
  open: boolean;
  dashboard: QoderDashboardData | null;
  currency: DisplayCurrency;
  isDark?: boolean;
  privacyMode?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'copy-markdown'): void;
  (e: 'notify', payload: { msg: string; type: 'success' | 'info' | 'warning' | 'error' }): void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const copyingImg = ref(false);
const copiedImg = ref(false);

function fmt(val: number): string {
  return formatCredits(val, props.currency);
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function renderCard() {
  const canvas = canvasRef.value;
  const d = props.dashboard;
  if (!canvas || !d) return;

  const W = 720;
  const H = 430;
  const dpr = 2;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(dpr, dpr);
  const dark = Boolean(props.isDark);

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  if (dark) {
    bg.addColorStop(0, '#13102b');
    bg.addColorStop(1, '#1d1742');
  } else {
    bg.addColorStop(0, '#f8fafc');
    bg.addColorStop(1, '#eef2ff');
  }
  drawRoundedRect(ctx, 0, 0, W, H, 24);
  ctx.fillStyle = bg;
  ctx.fill();

  // Subtle ambient radial glow
  const glow = ctx.createRadialGradient(W - 110, 60, 10, W - 110, 60, 260);
  glow.addColorStop(0, dark ? 'rgba(99,102,241,0.22)' : 'rgba(99,102,241,0.12)');
  glow.addColorStop(1, 'rgba(99,102,241,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = dark ? '#f8fafc' : '#0f172a';
  ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif';
  ctx.fillText('Qoder AI 效能战报', 32, 46);

  const userLabel = props.privacyMode
    ? '已脱敏账号'
    : `${d.user.name || d.user.email}${d.kpi.orgName ? ` · ${d.kpi.orgName}` : ''}`;
  ctx.fillStyle = dark ? 'rgba(226,232,240,0.65)' : 'rgba(51,65,85,0.7)';
  ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(`${userLabel}  ·  ${dayjs().format('YYYY-MM-DD HH:mm')}`, 32, 68);

  // Health pill on top right
  if (d.finops) {
    const score = d.finops.healthScore;
    const pillColor = score >= 75 ? '#34d399' : score >= 55 ? '#fbbf24' : '#fb7185';
    drawRoundedRect(ctx, W - 156, 26, 124, 34, 17);
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)';
    ctx.fill();
    ctx.fillStyle = pillColor;
    ctx.font = '700 13px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`健康分 ${score}/100`, W - 140, 48);
  }

  // 4 Hero KPI cards
  const k = d.kpi;
  const cards = [
    { label: '今日消耗', val: fmt(k.todayCredits), sub: `${k.todayCalls} 次调用`, accent: '#f59e0b' },
    { label: '有效余量', val: fmt(k.effectiveRemainingCredits), sub: `已用 ${k.usagePercentage}%`, accent: '#38bdf8' },
    { label: '每日安全线', val: fmt(k.remainingDailyAvg), sub: `燃烧率 ${k.burnRate.toFixed(1)}x`, accent: '#818cf8' },
    { label: '区间累计', val: fmt(k.rangeTotalCredits), sub: `余 ${k.remainingWorkdays} 工作日`, accent: '#34d399' },
  ];

  const cardW = (W - 64 - 36) / 4;
  cards.forEach((c, idx) => {
    const x = 32 + idx * (cardW + 12);
    const y = 92;
    drawRoundedRect(ctx, x, y, cardW, 92, 14);
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.88)';
    ctx.fill();
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = dark ? 'rgba(226,232,240,0.65)' : 'rgba(71,85,105,0.8)';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText(c.label, x + 14, y + 24);

    ctx.fillStyle = c.accent;
    ctx.font = '700 20px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(c.val, x + 14, y + 54);

    ctx.fillStyle = dark ? 'rgba(226,232,240,0.55)' : 'rgba(100,116,139,0.85)';
    ctx.font = '500 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(c.sub, x + 14, y + 76);
  });

  // Bottom Left: Top Models
  const leftX = 32;
  const botY = 202;
  const leftW = 320;
  const botH = 176;
  drawRoundedRect(ctx, leftX, botY, leftW, botH, 14);
  ctx.fillStyle = dark ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.85)';
  ctx.fill();
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)';
  ctx.stroke();

  ctx.fillStyle = dark ? '#e2e8f0' : '#1e293b';
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText('今日主力模型分布', leftX + 16, botY + 26);

  const models = (d.todayModelStats ?? []).slice(0, 4);
  const barColors = ['#818cf8', '#38bdf8', '#f59e0b', '#34d399'];
  if (models.length === 0) {
    ctx.fillStyle = dark ? 'rgba(226,232,240,0.45)' : 'rgba(100,116,139,0.65)';
    ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('今日暂无模型调用记录', leftX + 16, botY + 68);
  } else {
    models.forEach((m, i) => {
      const rowY = botY + 50 + i * 30;
      ctx.fillStyle = dark ? '#cbd5e1' : '#334155';
      ctx.font = '500 11px ui-monospace, SFMono-Regular, monospace';
      const name = m.model.length > 22 ? `${m.model.slice(0, 21)}…` : m.model;
      ctx.fillText(name, leftX + 16, rowY);

      const pctText = `${m.percentage.toFixed(0)}%`;
      ctx.fillStyle = dark ? 'rgba(226,232,240,0.65)' : 'rgba(71,85,105,0.8)';
      ctx.fillText(pctText, leftX + leftW - 44, rowY);

      drawRoundedRect(ctx, leftX + 16, rowY + 6, leftW - 32, 6, 3);
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
      ctx.fill();

      const fillW = Math.max(8, ((leftW - 32) * Math.min(100, m.percentage)) / 100);
      drawRoundedRect(ctx, leftX + 16, rowY + 6, fillW, 6, 3);
      ctx.fillStyle = barColors[i % barColors.length]!;
      ctx.fill();
    });
  }

  // Bottom Right: ROI & Governance Summary
  const rightX = leftX + leftW + 16;
  const rightW = W - 32 - rightX;
  drawRoundedRect(ctx, rightX, botY, rightW, botH, 14);
  ctx.fillStyle = dark ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.85)';
  ctx.fill();
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)';
  ctx.stroke();

  ctx.fillStyle = dark ? '#e2e8f0' : '#1e293b';
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText('AI 代码产出与治理概览', rightX + 16, botY + 26);

  const a = d.analytics;
  const summaryRows = [
    { k: 'AI 采纳率', v: a ? `${a.acceptanceRate.toFixed(1)}% (${a.acceptedLines.toLocaleString()} 行)` : '暂无数据' },
    { k: 'Git 落袋行', v: a ? `${a.committedAiLines.toLocaleString()} 行 · 占比 ${a.aiShareRate.toFixed(1)}%` : '暂无数据' },
    { k: '单位经济性', v: a && a.committedAiLines > 0 ? `¥${a.cnyPer100CommittedLines.toFixed(2)} / 百行提交` : '—' },
    { k: 'ACWR 负荷比', v: d.finops ? `${d.finops.acwr.toFixed(2)}x · ${d.finops.healthLabel}` : '—' },
    { k: '距离额度重置', v: d.finops?.resetCountdownText ?? '—' },
  ];

  summaryRows.forEach((row, i) => {
    const ry = botY + 54 + i * 25;
    ctx.fillStyle = dark ? 'rgba(226,232,240,0.6)' : 'rgba(71,85,105,0.75)';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText(row.k, rightX + 16, ry);

    ctx.fillStyle = dark ? '#f8fafc' : '#0f172a';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(row.v, rightX + 112, ry);
  });

  // Footer watermark
  ctx.fillStyle = dark ? 'rgba(226,232,240,0.4)' : 'rgba(100,116,139,0.65)';
  ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText('Generated locally by Qoder 用量统计助手 · 数据仅本地处理', 32, H - 18);
}

watch(
  () => [props.open, props.dashboard, props.currency, props.isDark, props.privacyMode],
  async () => {
    if (props.open) {
      await nextTick();
      renderCard();
    }
  },
);

async function copyImage() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  copyingImg.value = true;
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('生成图片失败');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    copiedImg.value = true;
    setTimeout(() => {
      copiedImg.value = false;
    }, 1200);
    emit('notify', { msg: '已复制高清战报图片到剪贴板', type: 'success' });
  } catch {
    emit('notify', { msg: '浏览器限制直接复制图片，请点击「下载 PNG」', type: 'warning' });
  } finally {
    copyingImg.value = false;
  }
}

function downloadPng() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const link = document.createElement('a');
  link.download = `qoder-report-${dayjs().format('YYYY-MM-DD-HHmm')}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
  emit('notify', { msg: '已导出高清 PNG 效能战报', type: 'success' });
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="!max-w-2xl !p-5">
      <DialogTitle class="text-sm font-bold flex items-center gap-2">
        <span class="i-lucide-image w-4 h-4 text-indigo-400" />
        导出可视化效能战报
      </DialogTitle>
      <DialogDescription class="text-[11px] opacity-70 mt-1">
        2x 高清本地渲染，自动同步当前深浅色与隐私脱敏状态，适合周报、团队同步或个人复盘。
      </DialogDescription>

      <div class="mt-3 rounded-xl overflow-hidden border border-black/8 dark:border-white/10 shadow-sm">
        <canvas ref="canvasRef" class="w-full h-auto block" />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 mt-4">
        <Button variant="secondary" size="sm" icon="i-lucide-file-text" @click="emit('copy-markdown')">
          复制 Markdown 文本
        </Button>
        <div class="flex items-center gap-2">
          <Button variant="secondary" size="sm" icon="i-lucide-download" @click="downloadPng">
            下载 PNG
          </Button>
          <Button
            :variant="copiedImg ? 'success' : 'primary'"
            size="sm"
            :loading="copyingImg"
            :icon="copiedImg ? 'i-lucide-check' : 'i-lucide-copy'"
            @click="copyImage"
          >
            {{ copiedImg ? '已复制图片' : '复制图片' }}
          </Button>
          <DialogClose as-child>
            <Button variant="ghost" size="sm">关闭</Button>
          </DialogClose>
        </div>
      </div>
    </DialogContent>
  </DialogRoot>
</template>
