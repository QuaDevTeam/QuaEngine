<script lang="ts">
  import { Article, TableOfContents } from 'svedocs/theme';
  import type { SvedocsDocsShellProps } from 'svedocs/theme/types';
  import { normalizePath, resolveLocalizedHref } from 'svedocs/theme/headless';
  import { BookOpen, ArrowUpRight } from '@lucide/svelte';
  import Sidebar from './Sidebar.svelte';
  import EditorDownloads from './EditorDownloads.svelte';

  const FIRST_STORY_SCOPE = '/docs/getting-started/first-story';
  const EDITOR_DOWNLOADS_SCOPE = '/docs/editor/downloads';

  let { page, navigationTree = [], content, context, tocController, themeComponents = {} }: SvedocsDocsShellProps = $props();
  let sidebarEl: HTMLElement | undefined = $state();
  const sourceUrl = $derived(typeof page.frontmatter.source === 'string' ? `https://github.com/QuaDevTeam/QuaEngine/blob/main/${page.frontmatter.source}` : undefined);
  const firstStoryHref = $derived(resolveLocalizedHref(FIRST_STORY_SCOPE, context));
  const showFirstStoryNote = $derived.by(() => {
    const scopePath = normalizePath(page.scopePath);
    const inOnboarding = scopePath === '/docs' || scopePath === '/docs/getting-started' || scopePath.startsWith('/docs/getting-started/');
    const onFirstStory = scopePath === FIRST_STORY_SCOPE
      || scopePath.startsWith(`${FIRST_STORY_SCOPE}/`)
      || normalizePath(page.routePath) === normalizePath(firstStoryHref);
    return inOnboarding && !onFirstStory;
  });
  const isEditorDownloads = $derived(normalizePath(page.scopePath) === EDITOR_DOWNLOADS_SCOPE);

  // Fallback for browsers without scroll-driven animations, and for reduced-motion
  // mode where global CSS disables animations while static scroll fades remain useful.
  $effect(() => {
    const scroller = sidebarEl;
    const _key = `${page.routePath}:${showFirstStoryNote}`;
    if (!scroller || typeof window === 'undefined') return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const supportsScrollTimeline = typeof CSS !== 'undefined'
      && CSS.supports('animation-timeline', '--qua-sidebar-scroll')
      && CSS.supports('timeline-scope', '--qua-sidebar-scroll');
    let observer: IntersectionObserver | undefined;
    let start: HTMLDivElement | undefined;
    let end: HTMLDivElement | undefined;

    const teardown = () => {
      observer?.disconnect();
      observer = undefined;
      start?.remove();
      end?.remove();
      start = undefined;
      end = undefined;
      scroller.classList.remove('more-start', 'more-end');
    };

    const sync = () => {
      teardown();
      if (supportsScrollTimeline && !reducedMotion.matches) return;
      start = document.createElement('div');
      end = document.createElement('div');
      start.setAttribute('aria-hidden', 'true');
      end.setAttribute('aria-hidden', 'true');
      start.style.cssText = 'min-inline-size: 1px; min-block-size: 1px; margin-block-end: -1px; pointer-events: none;';
      end.style.cssText = 'min-inline-size: 1px; min-block-size: 1px; margin-block-start: -1px; pointer-events: none;';
      scroller.prepend(start);
      scroller.append(end);
      observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
          scroller.classList.toggle(target === start ? 'more-start' : 'more-end', !isIntersecting);
        }
      }, { root: scroller, rootMargin: '1px' });
      observer.observe(start);
      observer.observe(end);
    };

    sync();
    reducedMotion.addEventListener('change', sync);
    return () => {
      reducedMotion.removeEventListener('change', sync);
      teardown();
    };
  });
</script>

<div class="qua-docs-shell">
  <div class="qua-docs-sidebar-frame">
    <aside class="qua-docs-sidebar" bind:this={sidebarEl} aria-label={context.t('nav.documentation')}>
      <a class="sidebar-home" href={resolveLocalizedHref('/docs', context)}><BookOpen size={17} /> {context.t('qua.handbook')} <span>0.1</span></a>
      <nav><Sidebar items={navigationTree} currentPath={page.routePath} /></nav>
      {#if showFirstStoryNote}
        <a class="sidebar-note" href={firstStoryHref}><span aria-hidden="true">✦</span> {context.t('qua.firstStory')} <ArrowUpRight size={14} /></a>
      {/if}
    </aside>
  </div>
  <main id="content" class="qua-docs-main">
    <Article {page} {content} {context} {themeComponents} framed={false} hasDocHeaderSlot={isEditorDownloads}>
      <svelte:fragment slot="doc-header" let:breadcrumbs>
        <header class="sd-doc-header">
          <nav class="sd-doc-eyebrow" aria-label={context.t('article.breadcrumb')}>
            <span class="sd-doc-eyebrow-mark" aria-hidden="true"></span>
            {#each breadcrumbs as item, i}
              {#if i > 0}<span class="sd-doc-eyebrow-sep" aria-hidden="true">/</span>{/if}
              <a href={item.path}>{item.label}</a>
            {/each}
          </nav>
          <h1>{page.title}</h1>
          {#if page.description}
            <p class="sd-doc-lede">{page.description}</p>
          {/if}
        </header>
        {#if isEditorDownloads}
          <EditorDownloads {context} />
        {/if}
      </svelte:fragment>
    </Article>
    {#if sourceUrl}<a class="qua-source-link" href={sourceUrl}>{context.t('qua.editSource')} <ArrowUpRight size={14} /></a>{/if}
  </main>
  <div class="qua-docs-toc"><TableOfContents {page} controller={tocController} {context} /></div>
</div>
