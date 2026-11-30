<script lang="ts">
  import { tick } from 'svelte';
  import { SidebarTree } from 'svedocs/theme';
  import type { SvedocsSidebarProps } from 'svedocs/theme/types';

  let { items = [], currentPath = '', depth = 0 }: SvedocsSidebarProps = $props();
  let root: HTMLDivElement | undefined = $state();

  // When history navigation restores a page near its footer, the sticky sidebar
  // can shift partially above the viewport. Keep the active item visible within
  // the intersection of the sidebar box and the browser viewport.
  $effect(() => {
    const _path = currentPath;
    if (depth !== 0 || !root || typeof window === 'undefined') return;
    let cancelled = false;
    void (async () => {
      await tick();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (cancelled || !root) return;
      const active = root.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
      if (!active || !active.getClientRects().length) return;
      for (let container = root.parentElement; container && container !== document.body && container !== document.documentElement; container = container.parentElement) {
        if (!/(auto|scroll|overlay)/.test(getComputedStyle(container).overflowY)) continue;
        if (container.scrollHeight <= container.clientHeight) continue;
        const bounds = container.getBoundingClientRect();
        const target = active.getBoundingClientRect();
        const visibleTop = Math.max(bounds.top + container.clientTop, 0);
        const visibleBottom = Math.min(bounds.top + container.clientTop + container.clientHeight, window.innerHeight);
        if (visibleBottom <= visibleTop) break;
        const offset = target.top < visibleTop
          ? target.top - visibleTop - 8
          : target.bottom > visibleBottom
            ? target.bottom - visibleBottom + 8
            : 0;
        if (offset) container.scrollBy({ top: offset, behavior: 'instant' });
        break;
      }
    })();
    return () => { cancelled = true; };
  });
</script>

<div class="qua-sidebar-tree" bind:this={root}>
  <SidebarTree {items} {currentPath} {depth} />
</div>
