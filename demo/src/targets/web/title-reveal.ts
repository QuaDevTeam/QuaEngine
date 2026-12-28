import { PROGRESS_EXIT_MS, TITLE_REVEAL_MS } from '../../game/ui/loading'

/** Keep the two views registered. Only the light, progress and menu actions change. */
export async function revealTitle(root: HTMLElement) {
  const scene = document.querySelector<HTMLElement>('.qua-asset-loading')
  const transfer = scene?.querySelector<HTMLElement>('[data-qui-id="loading-transfer"]')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  if (!scene || !transfer || document.hidden || reduced.matches)
    return

  const actions = Array.from(root.querySelectorAll<HTMLElement>('[data-qui-id="demo-title-actions"] button'))
  const animations = [
    transfer.animate([{ opacity: 1 }, { opacity: 0, translate: '0 -8px' }], {
      duration: PROGRESS_EXIT_MS,
      easing: 'ease-out',
      fill: 'forwards',
    }),
    scene.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: TITLE_REVEAL_MS,
      easing: 'ease-in-out',
      fill: 'forwards',
    }),
    ...actions.map((item, i) => item.animate([
      { opacity: 0, translate: '0 14px' },
      { opacity: getComputedStyle(item).opacity, translate: '0 0' },
    ], { delay: 300 + 44 * i, duration: 320, easing: 'ease-out', fill: 'backwards' })),
  ]
  const finish = () => animations.forEach(animation => animation.finish())
  document.addEventListener('visibilitychange', finish)
  reduced.addEventListener('change', finish)
  try {
    await Promise.allSettled(animations.map(animation => animation.finished))
  }
  finally {
    document.removeEventListener('visibilitychange', finish)
    reduced.removeEventListener('change', finish)
  }
  // Keep the end pose until the guard detaches. The same host may be used
  // for another load and must start fully opaque again.
  return () => animations.forEach(animation => animation.cancel())
}
