<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue';
import { Kbd } from '@/components/ui';

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: string;
  kbd?: string;
  keywords?: string;
  onSelect: () => void;
}

const props = defineProps<{
  open: boolean;
  items: CommandItem[];
  isDark?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
}>();

const query = ref('');
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.items;
  return props.items.filter((item) => {
    const hay = `${item.label} ${item.group} ${item.hint ?? ''} ${item.keywords ?? ''}`.toLowerCase();
    return q.split(/\s+/).every((part) => hay.includes(part));
  });
});

const grouped = computed(() => {
  const map = new Map<string, Array<CommandItem & { flatIndex: number }>>();
  filtered.value.forEach((item, idx) => {
    const arr = map.get(item.group) ?? [];
    arr.push({ ...item, flatIndex: idx });
    map.set(item.group, arr);
  });
  return Array.from(map.entries()).map(([group, list]) => ({ group, list }));
});

watch(
  () => props.open,
  async (val) => {
    if (val) {
      query.value = '';
      activeIndex.value = 0;
      await nextTick();
      inputRef.value?.focus();
    }
  },
);

watch(filtered, () => {
  activeIndex.value = 0;
});

function close() {
  emit('update:open', false);
}

function runItem(item: CommandItem) {
  close();
  item.onSelect();
}

function scrollActiveIntoView() {
  nextTick(() => {
    const el = listRef.value?.querySelector<HTMLElement>(`[data-cmd-idx="${activeIndex.value}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  });
}

function handleKeydown(e: KeyboardEvent) {
  const total = filtered.value.length;
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (total > 0) {
      activeIndex.value = (activeIndex.value + 1) % total;
      scrollActiveIntoView();
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (total > 0) {
      activeIndex.value = (activeIndex.value - 1 + total) % total;
      scrollActiveIntoView();
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const target = filtered.value[activeIndex.value];
    if (target) runItem(target);
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition-opacity duration-[180ms] ease-[var(--motion-ease-out)]"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-opacity duration-[120ms] ease-[var(--motion-ease-in)]"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="open"
        class="fixed inset-0 z-[70] flex items-start justify-center pt-[10vh] px-3 bg-black/40 backdrop-blur-xs"
        @click.self="close"
        @keydown="handleKeydown"
      >
        <div
          class="w-full max-w-[460px] rounded-2xl border shadow-[0_24px_60px_rgba(0,0,0,0.35)] backdrop-blur-2xl overflow-hidden apple-popover-motion"
          data-state="open"
          data-side="bottom"
          :class="
            isDark
              ? 'bg-[#171433]/96 border-white/12 text-slate-100'
              : 'bg-white/96 border-black/10 text-slate-900'
          "
        >
          <!-- Search bar -->
          <div
            class="flex items-center gap-2.5 px-3.5 py-2.5 border-b"
            :class="isDark ? 'border-white/10' : 'border-black/[0.06]'"
          >
            <span class="i-lucide-search w-4 h-4 opacity-55 shrink-0" />
            <input
              ref="inputRef"
              v-model="query"
              type="text"
              placeholder="输入命令、面板名、时间范围或会话 ID…"
              class="flex-1 bg-transparent text-xs outline-none placeholder:opacity-50"
            />
            <Kbd>ESC</Kbd>
          </div>

          <!-- Results -->
          <div ref="listRef" class="max-h-[300px] overflow-y-auto p-1.5 space-y-2">
            <template v-if="grouped.length">
              <div v-for="sec in grouped" :key="sec.group" class="space-y-0.5">
                <div class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
                  {{ sec.group }}
                </div>
                <button
                  v-for="item in sec.list"
                  :key="item.id"
                  :data-cmd-idx="item.flatIndex"
                  type="button"
                  class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer border-0 transition-colors duration-[90ms]"
                  :class="
                    activeIndex === item.flatIndex
                      ? 'bg-[#007AFF] text-white'
                      : isDark
                        ? 'bg-transparent text-slate-200 hover:bg-white/[0.06]'
                        : 'bg-transparent text-slate-800 hover:bg-black/[0.04]'
                  "
                  @mouseenter="activeIndex = item.flatIndex"
                  @click="runItem(item)"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <span :class="item.icon" class="w-3.5 h-3.5 shrink-0 opacity-85" />
                    <span class="font-medium truncate">{{ item.label }}</span>
                    <span
                      v-if="item.hint"
                      class="text-[10px] truncate"
                      :class="activeIndex === item.flatIndex ? 'text-white/75' : 'opacity-55'"
                    >
                      {{ item.hint }}
                    </span>
                  </div>
                  <Kbd
                    v-if="item.kbd"
                    :class="activeIndex === item.flatIndex ? '!bg-white/20 !text-white !border-white/25' : ''"
                  >
                    {{ item.kbd }}
                  </Kbd>
                </button>
              </div>
            </template>
            <div v-else class="py-8 text-center text-xs opacity-55">
              没有匹配的命令，换个关键词试试
            </div>
          </div>

          <!-- Footer hint -->
          <div
            class="px-3.5 py-1.5 border-t flex items-center justify-between text-[10px] opacity-55"
            :class="isDark ? 'border-white/8 bg-white/[0.02]' : 'border-black/[0.05] bg-black/[0.02]'"
          >
            <span class="inline-flex items-center gap-1.5">
              <Kbd>↑</Kbd><Kbd>↓</Kbd> 选择
              <Kbd class="ml-1">↵</Kbd> 执行
            </span>
            <span>全局快捷唤起 ⌘K / Ctrl+K</span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
