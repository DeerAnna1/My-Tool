/**
 * 长按拖拽排序的共享配置（SortableJS 选项，vue-draggable-plus 原样透传）
 *
 * 调研市面方案后的组合（SortableJS 官方推荐 + 常见生产实践）：
 * - delay + delayOnTouchOnly：触摸设备长按后才进入拖拽，鼠标端不延迟；
 *   delay 不宜过长（260ms 会被感知为「不灵敏」），180ms 是社区常用值。
 * - touchStartThreshold：长按等待期内手指移动超过阈值（px）→ 判定为「用户想滚动」，
 *   立即取消拖拽意图并把事件还给滚动。这是「拖拽不抢滚动」的关键。
 * - forceFallback + fallbackTolerance：绕开移动端原生 HTML5 DnD 的兼容问题
 *   （iOS 原生拖拽不触发、安卓卡顿）；fallbackTolerance 允许按住后的轻微抖动
 *   不算移动，否则长按成功后手指抖 1px 拖拽就被取消，表现就是「拖不动」。
 * - forceAutoScrollFallback：模拟拖拽下拖到列表边缘也能自动滚动。
 */
export const dragSortOptions = {
  animation: 180,
  delay: 180,
  delayOnTouchOnly: true,
  touchStartThreshold: 8,
  forceFallback: true,
  fallbackTolerance: 6,
  fallbackClass: 'drag-sort-fallback',
  ghostClass: 'drag-sort-ghost',
  chosenClass: 'drag-sort-chosen',
  forceAutoScrollFallback: true
} as const

/** 拖拽开始时的触觉反馈（Android 支持；iOS Safari 不支持 vibrate，静默忽略） */
export function dragHaptic(): void {
  try {
    navigator.vibrate?.(12)
  } catch {
    /* 不支持则忽略 */
  }
}
