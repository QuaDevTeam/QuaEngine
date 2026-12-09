<script lang="ts">
  import { onMount } from 'svelte';
  import { ArrowDownToLine, ArrowUpRight, Check, Copy, ExternalLink, Laptop, Monitor, Terminal } from '@lucide/svelte';
  import type { SvedocsThemeContext } from 'svedocs/theme/types';

  type Channel = 'stable' | 'beta';
  type PlatformKey = 'macos-arm64' | 'windows-x64' | 'linux-x64';

  interface ReleaseAssetInfo {
    name: string;
    url: string;
    size: number;
    sha256?: string;
  }

  interface ChannelReleaseState {
    status: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
    version?: string;
    publishedAt?: string;
    htmlUrl?: string;
    manifestUrl?: string;
    assets: Partial<Record<PlatformKey, ReleaseAssetInfo>>;
  }

  interface GitHubReleaseAsset {
    name?: string;
    browser_download_url?: string;
    size?: number;
    digest?: string | null;
  }

  interface GitHubReleasePayload {
    name?: string;
    tag_name?: string;
    html_url?: string;
    published_at?: string;
    body?: string;
    assets?: GitHubReleaseAsset[];
  }

  const REPO = 'QuaDevTeam/QuaEngine';
  const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
  const PLATFORMS: { key: PlatformKey; platform: 'macos' | 'windows' | 'linux'; arch: 'arm64' | 'x64' }[] = [
    { key: 'macos-arm64', platform: 'macos', arch: 'arm64' },
    { key: 'windows-x64', platform: 'windows', arch: 'x64' },
    { key: 'linux-x64', platform: 'linux', arch: 'x64' }
  ];

  let { context }: { context: SvedocsThemeContext } = $props();
  const isEn = $derived(context.localeCode === 'en');

  let activeChannel = $state<Channel>('stable');
  let userSelectedChannel = $state(false);
  let detectedPlatform = $state<PlatformKey | null>(null);
  let channels = $state<Record<Channel, ChannelReleaseState>>({
    stable: { status: 'idle', assets: {} },
    beta: { status: 'idle', assets: {} }
  });

  let containerEl: HTMLElement | undefined = $state();
  let stableTabEl: HTMLButtonElement | undefined = $state();
  let betaTabEl: HTMLButtonElement | undefined = $state();

  function registerPanel(node: HTMLElement, channel: Channel) {
    const onBeforeMatch = () => {
      userSelectedChannel = true;
      activeChannel = channel;
    };
    node.addEventListener('beforematch', onBeforeMatch);
    return {
      destroy() {
        node.removeEventListener('beforematch', onBeforeMatch);
      }
    };
  }

  const copy = $derived(isEn ? {
    eyebrow: 'DESKTOP WORKSPACE',
    title: 'Download QuaEngine Editor',
    subtitle: 'Standalone Electron authoring workspace with automatic updates and isolated stable / beta profiles.',
    tablistLabel: 'Release channels',
    stableTab: 'Stable',
    betaTab: 'Beta',
    recommended: 'Recommended',
    checking: 'Checking GitHub Releases…',
    noReleaseTitle: 'No public Editor release is published on this channel yet',
    noReleaseBody: 'Our CI release and auto-update pipeline is ready. Prebuilt packages will appear here automatically as soon as the first release tag is published on GitHub.',
    switchToBeta: 'Beta build is available — view Beta downloads',
    switchToStable: 'Stable build is available — view Stable downloads',
    sourceJump: 'Run from source now',
    viewReleases: 'GitHub Releases',
    viewManifest: 'Channel manifest',
    errorNote: 'Could not reach GitHub Releases right now. Check the GitHub Releases page directly for available packages.',
    comingSoon: 'Awaiting first release',
    downloadPrefix: 'Download',
    shaLabel: 'SHA-256',
    copySha: (label: string) => `Copy SHA-256 for ${label}`,
    copied: 'Copied',
    copyFailed: 'Copy failed',
    platforms: {
      'macos-arm64': {
        label: 'macOS (Apple Silicon)',
        short: 'macOS arm64',
        note: 'Developer ID signed & Apple notarized (.tar.gz)'
      },
      'windows-x64': {
        label: 'Windows (x64)',
        short: 'Windows x64',
        note: 'Portable archive, extract and run (currently unsigned)'
      },
      'linux-x64': {
        label: 'Linux (x64)',
        short: 'Linux x64',
        note: 'Portable x86_64 desktop archive (.tar.gz)'
      }
    } as Record<PlatformKey, { label: string; short: string; note: string }>
  } : {
    eyebrow: '桌面创作工作区',
    title: '下载 QuaEngine Editor',
    subtitle: '独立桌面版 Electron 编辑器，内置应用自动更新与独立的稳定版 / 测试版配置目录。',
    tablistLabel: '发布频道',
    stableTab: '稳定版 Stable',
    betaTab: '测试版 Beta',
    recommended: '推荐',
    checking: '正在查询 GitHub Releases…',
    noReleaseTitle: '当前频道尚无公开 Editor Release',
    noReleaseBody: 'CI 发版与自动更新管线已就绪。首个版本通过 GitHub Releases 发布后，此处会自动显示对应平台的下载按钮、文件大小与校验值。',
    switchToBeta: '测试版已有可用构建，切换到 Beta 下载',
    switchToStable: '稳定版已有可用构建，切换到 Stable 下载',
    sourceJump: '先从源码启动',
    viewReleases: '前往 GitHub Releases',
    viewManifest: '查看频道清单',
    errorNote: '暂时无法连接 GitHub Releases 接口，你可以直接前往 GitHub Releases 页面查看最新安装包。',
    comingSoon: '等待首个版本发布',
    downloadPrefix: '下载',
    shaLabel: 'SHA-256',
    copySha: (label: string) => `复制 ${label} 的 SHA-256 校验值`,
    copied: '已复制',
    copyFailed: '复制失败',
    platforms: {
      'macos-arm64': {
        label: 'macOS (Apple Silicon)',
        short: 'macOS arm64',
        note: 'Developer ID 签名并经 Apple 公证（.tar.gz）'
      },
      'windows-x64': {
        label: 'Windows (x64)',
        short: 'Windows x64',
        note: '免安装压缩包，解压即可运行（当前未签名）'
      },
      'linux-x64': {
        label: 'Linux (x64)',
        short: 'Linux x64',
        note: 'x86_64 桌面压缩包，解压即可运行（.tar.gz）'
      }
    } as Record<PlatformKey, { label: string; short: string; note: string }>
  });

  function detectHostPlatform(): PlatformKey | null {
    if (typeof navigator === 'undefined') return null;
    const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
    const raw = `${uaData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
    if (raw.includes('mac')) return 'macos-arm64';
    if (raw.includes('win')) return 'windows-x64';
    if (raw.includes('linux')) return 'linux-x64';
    return null;
  }

  function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    const mb = bytes / (1024 * 1024);
    return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
  }

  function extractVersion(payload: GitHubReleasePayload): string | undefined {
    for (const candidate of [payload.name, payload.body, payload.tag_name]) {
      if (typeof candidate !== 'string') continue;
      const match = candidate.match(/\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/);
      if (match) return match[1];
    }
    return undefined;
  }

  function extractSha256(digest: string | null | undefined): string | undefined {
    if (typeof digest !== 'string') return undefined;
    const match = digest.match(/^sha256:([a-f0-9]{64})$/i);
    return match ? match[1].toLowerCase() : undefined;
  }

  async function loadChannel(channel: Channel, signal: AbortSignal): Promise<ChannelReleaseState> {
    const tag = `editor-${channel}-latest`;
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${tag}`, {
      signal,
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (response.status === 404) {
      return { status: 'empty', assets: {} };
    }
    if (!response.ok) {
      return { status: 'error', assets: {} };
    }
    const payload = (await response.json()) as GitHubReleasePayload;
    const assets: Partial<Record<PlatformKey, ReleaseAssetInfo>> = {};
    let manifestUrl: string | undefined;
    for (const asset of payload.assets ?? []) {
      if (!asset?.name || !asset.browser_download_url) continue;
      if (asset.name === `QuaEngine-Editor-${channel}-manifest.json`) {
        manifestUrl = asset.browser_download_url;
        continue;
      }
      for (const spec of PLATFORMS) {
        const expected = `QuaEngine-Editor-${channel}-${spec.platform}-${spec.arch}.tar.gz`;
        if (asset.name === expected) {
          assets[spec.key] = {
            name: asset.name,
            url: asset.browser_download_url,
            size: Number(asset.size ?? 0),
            sha256: extractSha256(asset.digest)
          };
        }
      }
    }
    if (!Object.keys(assets).length) {
      return { status: 'empty', assets: {} };
    }
    return {
      status: 'ready',
      version: extractVersion(payload),
      publishedAt: payload.published_at,
      htmlUrl: payload.html_url || RELEASES_PAGE,
      manifestUrl,
      assets
    };
  }

  function selectChannel(next: Channel, focusTab = false) {
    userSelectedChannel = true;
    activeChannel = next;
    if (focusTab) {
      const target = next === 'stable' ? stableTabEl : betaTabEl;
      target?.focus();
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function onTabKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      selectChannel(activeChannel === 'stable' ? 'beta' : 'stable', true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      selectChannel('stable', true);
    } else if (event.key === 'End') {
      event.preventDefault();
      selectChannel('beta', true);
    }
  }

  onMount(() => {
    detectedPlatform = detectHostPlatform();

    const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
    let lastMessage = '';

    const reportCopy = (button: HTMLElement, ok: boolean) => {
      const tip = button.nextElementSibling;
      if (!(tip instanceof HTMLElement)) return;
      clearTimeout(timers.get(button));
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      let message = ok ? copy.copied : copy.copyFailed;
      if (message === lastMessage) message += '\u00A0';
      lastMessage = message;
      tip.textContent = '';
      void button.offsetWidth;
      button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
      requestAnimationFrame(() => {
        tip.textContent = message;
      });
      timers.set(button, setTimeout(() => {
        button.removeAttribute('data-copied');
        button.removeAttribute('data-failed');
        tip.textContent = '';
      }, 2000));
    };

    const runCopy = async (button: HTMLElement, target: HTMLElement) => {
      const text = target.innerText.trim();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        reportCopy(button, true);
      } catch {
        reportCopy(button, false);
      }
    };

    const onCommand = (event: Event) => {
      const commandEvent = event as Event & { command?: string; source?: Element | null };
      if (commandEvent.command !== '--copy') return;
      if (!(commandEvent.source instanceof HTMLElement) || !(event.target instanceof HTMLElement)) return;
      if (!containerEl?.contains(commandEvent.source)) return;
      void runCopy(commandEvent.source, event.target);
    };

    const onClickFallback = (event: MouseEvent) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>('button[command="--copy"]');
      if (!button || !containerEl?.contains(button)) return;
      const targetId = button.getAttribute('commandfor');
      const target = targetId ? document.getElementById(targetId) : null;
      if (target) void runCopy(button, target);
    };

    const supportsInvoker = 'CommandEvent' in window;
    if (supportsInvoker) {
      document.addEventListener('command', onCommand, true);
    } else {
      document.addEventListener('click', onClickFallback);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    channels = {
      stable: { status: 'loading', assets: {} },
      beta: { status: 'loading', assets: {} }
    };

    void Promise.all([
      loadChannel('stable', controller.signal).catch((): ChannelReleaseState => ({ status: 'error', assets: {} })),
      loadChannel('beta', controller.signal).catch((): ChannelReleaseState => ({ status: 'error', assets: {} }))
    ]).then(([stableState, betaState]) => {
      if (controller.signal.aborted) return;
      channels = { stable: stableState, beta: betaState };
      if (!userSelectedChannel && stableState.status !== 'ready' && betaState.status === 'ready') {
        activeChannel = 'beta';
      }
    }).finally(() => clearTimeout(timeout));

    return () => {
      controller.abort();
      clearTimeout(timeout);
      if (supportsInvoker) {
        document.removeEventListener('command', onCommand, true);
      } else {
        document.removeEventListener('click', onClickFallback);
      }
    };
  });

  function formatDate(iso: string | undefined): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleDateString(context.languageTag, { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

<section class="qua-dl-center" bind:this={containerEl}>
  <div class="qua-dl-head">
    <div class="qua-dl-brand">
      <img src="/brand/quaeditor-icon.png" alt="" width="48" height="48" />
      <div>
        <p class="qua-dl-eyebrow">{copy.eyebrow}</p>
        <p class="qua-dl-title">{copy.title}</p>
      </div>
    </div>
    <div class="qua-dl-tablist" role="tablist" aria-label={copy.tablistLabel}>
      <button
        bind:this={stableTabEl}
        id="qua-dl-tab-stable"
        type="button"
        role="tab"
        aria-selected={activeChannel === 'stable'}
        tabindex={activeChannel === 'stable' ? 0 : -1}
        onclick={() => selectChannel('stable')}
        onkeydown={onTabKeydown}
      >
        <span>{copy.stableTab}</span>
        {#if channels.stable.version}
          <span class="qua-dl-ver">{channels.stable.version}</span>
        {/if}
      </button>
      <button
        bind:this={betaTabEl}
        id="qua-dl-tab-beta"
        type="button"
        role="tab"
        aria-selected={activeChannel === 'beta'}
        tabindex={activeChannel === 'beta' ? 0 : -1}
        onclick={() => selectChannel('beta')}
        onkeydown={onTabKeydown}
      >
        <span>{copy.betaTab}</span>
        {#if channels.beta.version}
          <span class="qua-dl-ver">{channels.beta.version}</span>
        {/if}
      </button>
    </div>
  </div>

  <p class="qua-dl-subtitle">{copy.subtitle}</p>

  <div class="qua-dl-panels">
    {#each (['stable', 'beta'] as const) as channel}
      {@const state = channels[channel]}
      {@const otherChannel = channel === 'stable' ? 'beta' : 'stable'}
      {@const otherReady = channels[otherChannel].status === 'ready'}
      <div
        use:registerPanel={channel}
        class="qua-dl-panel"
        role="tabpanel"
        aria-labelledby={`qua-dl-tab-${channel}`}
        hidden={activeChannel === channel ? undefined : ('until-found' as unknown as boolean)}
      >
        <div class="qua-dl-panel-inner">
          {#if state.status === 'ready'}
            <div class="qua-dl-meta">
              <span class="qua-dl-pill ready">
                {channel === 'stable' ? copy.stableTab : copy.betaTab}
                {#if state.version}&nbsp;v{state.version}{/if}
              </span>
              {#if state.publishedAt}
                <span class="qua-dl-date">{formatDate(state.publishedAt)}</span>
              {/if}
              <div class="qua-dl-meta-links">
                <a href={state.htmlUrl ?? RELEASES_PAGE} rel="noreferrer">{copy.viewReleases} <ExternalLink size={13} aria-hidden="true" /></a>
                {#if state.manifestUrl}
                  <a href={state.manifestUrl} rel="noreferrer">{copy.viewManifest} <ArrowUpRight size={13} aria-hidden="true" /></a>
                {/if}
              </div>
            </div>
          {:else if state.status === 'loading'}
            <div class="qua-dl-notice">
              <p>{copy.checking}</p>
            </div>
          {:else if state.status === 'error'}
            <div class="qua-dl-notice">
              <p>{copy.errorNote}</p>
              <div class="qua-dl-notice-actions">
                <a class="qua-dl-link" href={RELEASES_PAGE} rel="noreferrer">{copy.viewReleases} <ExternalLink size={14} aria-hidden="true" /></a>
                <a class="qua-dl-link subtle" href="#source-setup">{copy.sourceJump} <ArrowUpRight size={14} aria-hidden="true" /></a>
              </div>
            </div>
          {:else}
            <div class="qua-dl-notice">
              <p class="qua-dl-notice-title">{copy.noReleaseTitle}</p>
              <p>{copy.noReleaseBody}</p>
              <div class="qua-dl-notice-actions">
                {#if otherReady}
                  <button type="button" class="qua-dl-switch" onclick={() => selectChannel(otherChannel, true)}>
                    {otherChannel === 'beta' ? copy.switchToBeta : copy.switchToStable}
                  </button>
                {/if}
                <a class="qua-dl-link" href={RELEASES_PAGE} rel="noreferrer">{copy.viewReleases} <ExternalLink size={14} aria-hidden="true" /></a>
                <a class="qua-dl-link subtle" href="#source-setup">{copy.sourceJump} <ArrowUpRight size={14} aria-hidden="true" /></a>
              </div>
            </div>
          {/if}

          <div class="qua-dl-grid-wrap">
            <ul class="qua-dl-grid" role="list">
              {#each PLATFORMS as spec}
                {@const meta = copy.platforms[spec.key]}
                {@const asset = state.assets[spec.key]}
                {@const isRecommended = detectedPlatform === spec.key}
                {@const shaId = `qua-sha-${channel}-${spec.key}`}
                <li class="qua-dl-card" class:recommended={isRecommended}>
                  <div class="qua-dl-card-top">
                    <span class="qua-dl-card-icon" aria-hidden="true">
                      {#if spec.platform === 'macos'}
                        <Laptop size={18} />
                      {:else if spec.platform === 'windows'}
                        <Monitor size={18} />
                      {:else}
                        <Terminal size={18} />
                      {/if}
                    </span>
                    {#if isRecommended}
                      <span class="qua-dl-badge">{copy.recommended}</span>
                    {/if}
                  </div>
                  <p class="qua-dl-card-name">{meta.label}</p>
                  <p class="qua-dl-card-note">{meta.note}</p>

                  {#if asset}
                    <a
                      class="qua-dl-btn primary"
                      href={asset.url}
                      download={asset.name}
                    >
                      <ArrowDownToLine size={15} aria-hidden="true" />
                      <span>{copy.downloadPrefix} {meta.short}</span>
                      {#if asset.size}
                        <span class="qua-dl-size">{formatBytes(asset.size)}</span>
                      {/if}
                    </a>
                    {#if asset.sha256}
                      <div class="qua-dl-sha">
                        <span class="qua-dl-sha-label">{copy.shaLabel}</span>
                        <code id={shaId} title={asset.sha256}>{asset.sha256}</code>
                        <span class="qua-dl-copy-wrap">
                          <button
                            type="button"
                            class="qua-dl-copy-btn"
                            {...({ command: '--copy', commandfor: shaId } as Record<string, string>)}
                            aria-label={copy.copySha(meta.label)}
                          >
                            <span class="qua-dl-icon-copy" aria-hidden="true"><Copy size={13} /></span>
                            <span class="qua-dl-icon-check" aria-hidden="true"><Check size={13} /></span>
                          </button>
                          <span class="qua-dl-copy-tip" role="status"></span>
                        </span>
                      </div>
                    {/if}
                  {:else}
                    <span class="qua-dl-btn placeholder">
                      {copy.comingSoon}
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
        </div>
      </div>
    {/each}
  </div>
</section>
