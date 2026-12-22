<script setup lang="ts">
import type { ToolType } from '@/data/types'
defineProps<{ type: ToolType | 'home' | 'settings' | 'signout' | 'panel' | 'menu' | 'close' }>()
</script>
<template>
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <g v-if="type === 'home'">
      <rect x="3" y="3" width="7" height="7" rx="1.7"/><rect x="14" y="3" width="7" height="7" rx="1.7"/>
      <rect x="3" y="14" width="7" height="7" rx="1.7"/><rect x="14" y="14" width="7" height="7" rx="1.7"/>
    </g>
    <g v-else-if="type === 'knowledge_base'">
      <path d="M12 6C9.4 4.1 5 4 2.5 4.8V19C5 18.2 9.5 18.4 12 20c2.5-1.6 7-1.8 9.5-1V4.8C19 4 14.6 4.1 12 6Zm0 0v14M6 9h2.5M6 12.5h2.5"/>
    </g>
    <g v-else-if="type === 'note'">
      <path d="M4.5 18V6a3 3 0 0 1 3-3H17a3 3 0 0 1 3 3v9l-6 6H7.5a3 3 0 0 1-3-3ZM14 21v-4a2 2 0 0 1 2-2h4M9 8h6M9 12h3M3 8h3m-3 5h3"/>
    </g>
    <g v-else-if="type === 'vault'">
      <path d="M2 7a2.5 2.5 0 0 1 2.5-2.5H9l2.4 2.6h8.1A2.5 2.5 0 0 1 22 9.6v8a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 17.6ZM2.5 11H22"/>
    </g>
    <g v-else-if="type === 'image_maker'">
      <rect x="3" y="3" width="18" height="18" rx="3.5"/>
      <circle cx="8.5" cy="8.5" r="1.6"/><path d="m3.7 18 4-4a1.8 1.8 0 0 1 2.6 0l1.5 1.5 4.3-4.3a1.8 1.8 0 0 1 2.5 0l2.4 2.4"/>
    </g>
    <g v-else-if="type === 'settings'">
      <circle cx="12" cy="12" r="3.3"/>
      <path d="M10 2.8h4l.7 2.1 2 .9 2-.8 2.5 3.5-1.6 1.8v3.4l1.6 1.8-2.5 3.5-2-.8-2 .9-.7 2.1h-4l-.7-2.1-2-.9-2 .8-2.5-3.5 1.6-1.8v-3.4L2.8 8.5 5.3 5l2 .8 2-.9Z"/>
    </g>
    <path v-else-if="type === 'signout'" d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5m5-5H9"/>
    <g v-else-if="type === 'panel'"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4.5v15"/></g>
    <path v-else-if="type === 'menu'" d="M3 5h18M3 12h18M3 19h18"/>
    <path v-else d="M5 5l14 14m0-14L5 19"/>
  </svg>
</template>
