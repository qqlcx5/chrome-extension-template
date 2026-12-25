<script lang="ts" setup>
import { computed } from 'vue';
import { useThreadContext } from '../composables/useChatRuntime';
import MessageRoot from './MessageRoot.vue';

const props = withDefaults(
  defineProps<{
    compact?: boolean;
  }>(),
  {
    compact: false,
  },
);

const emit = defineEmits<{
  (e: 'copy', text: string): void;
  (e: 'open-settings'): void;
  (e: 'wikilink-click', target: string): void;
}>();

const { runtime } = useThreadContext();
const activePath = computed(() => runtime.activePath.value);
</script>

<template>
  <template v-if="activePath.length === 0">
    <slot name="empty" />
  </template>
  <template v-else>
    <template v-for="(item, idx) in activePath" :key="item.node.id">
      <slot
        name="message"
        :item="item"
        :index="idx"
        :is-last="idx === activePath.length - 1"
      >
        <MessageRoot
          :item="item"
          :is-last="idx === activePath.length - 1"
          :compact="props.compact"
          @copy="(text) => emit('copy', text)"
          @open-settings="emit('open-settings')"
          @wikilink-click="(target) => emit('wikilink-click', target)"
        />
      </slot>
    </template>
  </template>
</template>
