<template>
  <div class="tab-sk" role="status" aria-busy="true" aria-label="视图加载中">
    <aside class="tab-sk-side" aria-hidden="true">
      <div class="tab-sk-side-head">
        <span class="tab-sk-bar" style="width: 44%; height: 15px" />
        <span class="tab-sk-bar" style="width: 24%; height: 22px; border-radius: 6px" />
      </div>
      <div class="tab-sk-bar" style="width: 100%; height: 32px; border-radius: 8px" />
      <div class="tab-sk-list">
        <div v-for="n in 6" :key="n" class="tab-sk-item">
          <span class="tab-sk-bar" :style="{ width: n % 2 === 0 ? '68%' : '82%', height: '13px' }" />
          <span class="tab-sk-bar" :style="{ width: n % 2 === 0 ? '42%' : '54%', height: '10px' }" />
        </div>
      </div>
    </aside>
    <section class="tab-sk-main" aria-hidden="true">
      <div class="tab-sk-main-head">
        <span class="tab-sk-bar" style="width: 30%; height: 18px" />
        <span class="tab-sk-bar" style="width: 96px; height: 26px; border-radius: 7px" />
      </div>
      <div class="tab-sk-main-body">
        <span class="tab-sk-bar" style="width: 72%; height: 14px" />
        <span class="tab-sk-bar" style="width: 58%; height: 14px" />
        <span class="tab-sk-bar" style="width: 86%; height: 108px; border-radius: 10px" />
        <span class="tab-sk-bar" style="width: 76%; height: 14px" />
        <span class="tab-sk-bar" style="width: 48%; height: 14px" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.tab-sk {
  flex: 1; min-height: 0; width: 100%; display: flex; overflow: hidden;
  background: var(--bg-canvas);
}
.tab-sk-side {
  width: 280px; flex: none; padding: 12px; display: flex; flex-direction: column; gap: 10px;
  background: var(--bg-list); border-right: 1px solid var(--border);
}
.tab-sk-side-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tab-sk-list { display: flex; flex-direction: column; gap: 8px; margin-top: 2px; }
.tab-sk-item {
  padding: 10px; border-radius: 8px; border: 1px solid var(--border);
  background: var(--bg-canvas); display: flex; flex-direction: column; gap: 7px;
}
.tab-sk-main { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--bg-canvas); }
.tab-sk-main-head {
  height: 52px; flex: none; padding: 0 24px; border-bottom: 1px solid var(--border);
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.tab-sk-main-body {
  padding: 22px 28px; max-width: 820px; display: flex; flex-direction: column; gap: 13px;
}
.tab-sk-bar {
  display: block; border-radius: 6px;
  background: linear-gradient(90deg, var(--bg-subtle) 25%, var(--bg-hover) 50%, var(--bg-subtle) 75%);
  background-size: 200% 100%; animation: tab-sk-shimmer 1.35s ease-in-out infinite;
}
:global(html[data-theme="dark"]) .tab-sk-bar {
  background: linear-gradient(90deg, #1d2430 25%, #273142 50%, #1d2430 75%);
  background-size: 200% 100%;
}
@keyframes tab-sk-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
@media (prefers-reduced-motion: reduce) { .tab-sk-bar { animation: none; } }
@media (max-width: 720px) { .tab-sk-side { display: none; } }
</style>
