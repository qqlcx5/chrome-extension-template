<script lang="ts" setup>
import { type HTMLAttributes } from 'vue';
import { cn } from '@/utils/cn';

interface Props {
  selected?: boolean;
  class?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  selected: false,
});
</script>

<template>
  <tr
    :data-selected="props.selected ? 'true' : undefined"
    :class="
      cn(
        'group transition-colors',
        'hover:bg-black/[0.02] dark:hover:bg-white/[0.03]',
        props.selected && 'bg-ui-accent-subtle dark:bg-ui-accent-soft',
        $props.class
      )
    "
  >
    <slot />
  </tr>
</template>
