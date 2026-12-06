import type {
  EditorPlugin,
  EditorPluginContext,
  EditorPluginPanel,
  EditorProject,
  EditorSourceLocation,
} from '@quajs/editor-core'
import type {
  SpineEditorIndex,
  SpineIndexedAtlasPage,
  SpineIndexedSkeleton,
} from './indexer.js'

function isSpineIndex(value: unknown): value is SpineEditorIndex {
  return (
    value !== null
    && typeof value === 'object'
    && (value as SpineEditorIndex).version === 1
    && Array.isArray((value as SpineEditorIndex).skeletons)
  )
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className)
    node.className = className
  if (text !== undefined)
    node.textContent = text
  return node
}

function escapeSingleQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, '\\\'')
}

function showSnippet(skeleton: SpineIndexedSkeleton): string {
  const id = escapeSingleQuoted(skeleton.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'skeleton')
  const asset = escapeSingleQuoted((skeleton.skeletonPath ?? skeleton.atlasPath).replace(/^assets\//, ''))
  const atlas = escapeSingleQuoted(skeleton.atlasPath.replace(/^assets\//, ''))
  return `@ShowSpine('${id}', '${asset}', { atlas: '${atlas}', xPercent: 50, yPercent: 100, height: 920 })`
}

function bindSnippet(skeleton: SpineIndexedSkeleton): string {
  const id = escapeSingleQuoted(skeleton.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'skeleton')
  const asset = escapeSingleQuoted((skeleton.skeletonPath ?? skeleton.atlasPath).replace(/^assets\//, ''))
  const atlas = escapeSingleQuoted(skeleton.atlasPath.replace(/^assets\//, ''))
  return `@BindCharacterSpine('${id}', '${asset}', { atlas: '${atlas}' })`
}

export const spineEditorPlugin: EditorPlugin = {
  id: 'qua.spine.runtime',
  apiVersion: 1,
  panels: [
    {
      id: 'spine',
      title: 'Spine',
      acceptsSource(project, location) {
        if (/\.(?:atlas|skel)$/i.test(location.path))
          return true
        const data = project.plugins?.['qua.spine.runtime']?.data
        if (!isSpineIndex(data))
          return false
        return (
          data.skeletons.some(item => item.skeletonPath === location.path || item.atlasPath === location.path)
          || data.usages.some(usage => usage.path === location.path)
        )
      },
      mount(host: HTMLElement, context: EditorPluginContext): EditorPluginPanel {
        const root = el('div', 'qua-spine-panel')
        const header = el('div', 'qua-spine-header')
        const title = el('h2', 'qua-spine-title', 'Spine 骨骼与图集检查器')
        const search = el('input', 'qua-spine-search')
        search.type = 'search'
        search.placeholder = '筛选 .atlas 或骨骼名称...'
        header.append(title, search)

        const body = el('div', 'qua-spine-body')
        const list = el('div', 'qua-spine-list')
        const detail = el('div', 'qua-spine-detail')
        body.append(list, detail)
        root.append(header, body)
        host.replaceChildren(root)

        const statusBadge = el('span', 'qua-spine-status', 'Spine Ready')
        context.mountStatus?.(statusBadge)

        let project: EditorProject | undefined
        let selectedAtlas = ''
        let selectedRegion = ''
        let filterText = ''
        let visible = true
        let renderToken = 0
        const activeCanvases: HTMLCanvasElement[] = []

        const setStatus = (message: string) => {
          statusBadge.textContent = message
        }

        const copyText = async (text: string, label: string) => {
          try {
            await navigator.clipboard?.writeText(text)
            setStatus(`已复制 ${label}`)
          }
          catch {
            setStatus(`已生成 ${label}`)
          }
        }

        const releaseCanvases = () => {
          for (const canvas of activeCanvases.splice(0)) {
            canvas.width = 0
            canvas.height = 0
          }
        }

        const drawAtlasCanvas = (
          canvas: HTMLCanvasElement,
          image: HTMLImageElement,
          page: SpineIndexedAtlasPage,
        ) => {
          const texW = image.naturalWidth || page.width || 512
          const texH = image.naturalHeight || page.height || 512
          const maxSide = 440
          const scale = Math.min(1, maxSide / Math.max(texW, texH))
          canvas.width = Math.max(1, Math.round(texW * scale))
          canvas.height = Math.max(1, Math.round(texH * scale))
          const ctx = canvas.getContext('2d')
          if (!ctx)
            return
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
          for (const region of page.regions) {
            const w = region.rotate === 90 || region.rotate === 270 ? region.height : region.width
            const h = region.rotate === 90 || region.rotate === 270 ? region.width : region.height
            const active = region.name === selectedRegion
            ctx.strokeStyle = active ? '#ffb84d' : 'rgba(88, 166, 255, 0.55)'
            ctx.lineWidth = active ? 2 : 1
            ctx.strokeRect(region.x * scale, region.y * scale, w * scale, h * scale)
            if (active) {
              ctx.fillStyle = 'rgba(255, 184, 77, 0.22)'
              ctx.fillRect(region.x * scale, region.y * scale, w * scale, h * scale)
            }
          }
        }

        const renderDetail = async (skeleton: SpineIndexedSkeleton | undefined, indexData: SpineEditorIndex | undefined) => {
          const currentToken = ++renderToken
          releaseCanvases()
          if (!skeleton) {
            detail.replaceChildren(el('p', 'qua-spine-empty', '未在项目中发现 .atlas / Spine 骨骼资源，或在左侧选择骨骼以查看图集区域、皮肤与动画。'))
            return
          }

          const fragment = document.createDocumentFragment()
          const top = el('div', 'qua-spine-detail-top')
          const heading = el('div')
          heading.append(
            el('h3', 'qua-spine-name', skeleton.name),
            el('div', 'qua-spine-path', `${skeleton.skeletonPath ?? '未匹配骨骼文件'} · ${skeleton.atlasPath}`),
          )
          const actions = el('div', 'qua-spine-actions')
          const openAtlasBtn = el('button', 'qua-spine-btn', '打开 .atlas')
          openAtlasBtn.type = 'button'
          openAtlasBtn.addEventListener('click', () => context.openSource({ path: skeleton.atlasPath, line: 1, column: 1 }))
          actions.append(openAtlasBtn)
          if (skeleton.skeletonFormat === 'json' && skeleton.skeletonPath) {
            const openJsonBtn = el('button', 'qua-spine-btn', '打开 .json')
            openJsonBtn.type = 'button'
            openJsonBtn.addEventListener('click', () => context.openSource({ path: skeleton.skeletonPath!, line: 1, column: 1 }))
            actions.append(openJsonBtn)
          }
          const copyShowBtn = el('button', 'qua-spine-btn', '复制 @ShowSpine')
          copyShowBtn.type = 'button'
          copyShowBtn.addEventListener('click', () => void copyText(showSnippet(skeleton), '@ShowSpine'))
          const copyBindBtn = el('button', 'qua-spine-btn', '复制 @BindCharacterSpine')
          copyBindBtn.type = 'button'
          copyBindBtn.addEventListener('click', () => void copyText(bindSnippet(skeleton), '@BindCharacterSpine'))
          actions.append(copyShowBtn, copyBindBtn)
          top.append(heading, actions)
          fragment.append(top)

          const badges = el('div', 'qua-spine-badges')
          badges.append(
            el('span', 'qua-spine-badge', skeleton.spineVersion ? `Spine ${skeleton.spineVersion}` : skeleton.skeletonFormat === 'skel' ? 'Binary (.skel)' : 'Atlas Only'),
            el('span', 'qua-spine-badge', `${skeleton.pages.length} 图集页`),
            el('span', 'qua-spine-badge', `${skeleton.skins.length} 皮肤`),
            el('span', 'qua-spine-badge', `${skeleton.animations.length} 动画`),
          )
          if (skeleton.bonesCount !== undefined)
            badges.append(el('span', 'qua-spine-badge', `${skeleton.bonesCount} 骨骼`))
          if (skeleton.slotsCount !== undefined)
            badges.append(el('span', 'qua-spine-badge', `${skeleton.slotsCount} 插槽`))
          if (skeleton.width && skeleton.height)
            badges.append(el('span', 'qua-spine-badge', `${Math.round(skeleton.width)}×${Math.round(skeleton.height)}`))
          fragment.append(badges)

          const pagesSection = el('section', 'qua-spine-section')
          pagesSection.append(el('h4', undefined, '图集页与区域高亮'))
          for (const page of skeleton.pages) {
            const pageBox = el('div', 'qua-spine-page')
            const pageHeader = el('div', 'qua-spine-page-head', `${page.name} (${page.width ?? '?'}×${page.height ?? '?'}${page.pma ? ' · PMA' : ''}) · ${page.regions.length} 区域`)
            const canvasWrap = el('div', 'qua-spine-canvas-wrap')
            const regionList = el('div', 'qua-spine-chips')
            let loadedImage: HTMLImageElement | undefined
            const canvas = el('canvas', 'qua-spine-canvas')
            activeCanvases.push(canvas)

            for (const region of page.regions.slice(0, 64)) {
              const chip = el('button', `qua-spine-chip ${region.name === selectedRegion ? 'is-selected' : ''}`, `${region.name} (${region.width}×${region.height})`)
              chip.type = 'button'
              chip.addEventListener('click', () => {
                selectedRegion = selectedRegion === region.name ? '' : region.name
                for (const node of Array.from(regionList.children)) {
                  node.classList.toggle('is-selected', node === chip && selectedRegion === region.name)
                }
                if (loadedImage)
                  drawAtlasCanvas(canvas, loadedImage, page)
              })
              regionList.append(chip)
            }

            if (page.exists && project?.root && visible) {
              canvasWrap.append(canvas)
              void context.assetUrl(project.root, page.path, false).then((url) => {
                if (currentToken !== renderToken || !visible)
                  return
                const img = new Image()
                img.onload = () => {
                  if (currentToken !== renderToken || !visible)
                    return
                  loadedImage = img
                  drawAtlasCanvas(canvas, img, page)
                }
                img.onerror = () => {
                  if (currentToken === renderToken)
                    canvasWrap.textContent = '贴图解码失败'
                }
                img.src = url
              }).catch(() => {
                if (currentToken === renderToken)
                  canvasWrap.textContent = '贴图预览不可用'
              })
            }
            else {
              canvasWrap.textContent = page.exists ? '隐藏中' : `缺失贴图: ${page.path}`
            }

            pageBox.append(pageHeader, canvasWrap, regionList)
            pagesSection.append(pageBox)
          }
          fragment.append(pagesSection)

          const skinSection = el('section', 'qua-spine-section')
          skinSection.append(el('h4', undefined, '皮肤 (Skins)'))
          if (skeleton.skins.length === 0) {
            skinSection.append(el('p', 'qua-spine-muted', skeleton.skeletonFormat === 'skel' ? '二进制 .skel 的皮肤信息需在运行时解析' : '无皮肤定义'))
          }
          else {
            const chips = el('div', 'qua-spine-chips')
            const target = escapeSingleQuoted(skeleton.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'skeleton')
            for (const skinName of skeleton.skins) {
              const chip = el('button', 'qua-spine-chip', skinName)
              chip.type = 'button'
              chip.addEventListener('click', () => void copyText(`@SetSpineSkin('${target}', '${escapeSingleQuoted(skinName)}')`, `皮肤 ${skinName}`))
              chips.append(chip)
            }
            skinSection.append(chips)
          }
          fragment.append(skinSection)

          const animSection = el('section', 'qua-spine-section')
          animSection.append(el('h4', undefined, '动画轨道 (Animations)'))
          if (skeleton.animations.length === 0) {
            animSection.append(el('p', 'qua-spine-muted', skeleton.skeletonFormat === 'skel' ? '二进制 .skel 的动画列表需在运行时解析' : '无动画片段'))
          }
          else {
            const chips = el('div', 'qua-spine-chips')
            const target = escapeSingleQuoted(skeleton.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'skeleton')
            for (const anim of skeleton.animations) {
              const label = anim.duration > 0 ? `${anim.name} (${anim.duration}s)` : anim.name
              const chip = el('button', 'qua-spine-chip', label)
              chip.type = 'button'
              chip.addEventListener('click', () => void copyText(`@PlaySpineAnimation('${target}', '${escapeSingleQuoted(anim.name)}')`, `动画 ${anim.name}`))
              chips.append(chip)
            }
            animSection.append(chips)
          }
          fragment.append(animSection)

          if (indexData?.usages.length) {
            const usageSection = el('section', 'qua-spine-section')
            usageSection.append(el('h4', undefined, '脚本引用位置'))
            const usageList = el('div', 'qua-spine-usages')
            for (const usage of indexData.usages.slice(0, 40)) {
              const item = el('button', 'qua-spine-usage', `${usage.path}:${usage.line}  ${usage.symbol}`)
              item.type = 'button'
              item.title = usage.excerpt
              item.addEventListener('click', () => context.openSource({ path: usage.path, line: usage.line, column: usage.column }))
              usageList.append(item)
            }
            usageSection.append(usageList)
            fragment.append(usageSection)
          }

          detail.replaceChildren(fragment)
        }

        const render = () => {
          const pluginEntry = project?.plugins?.['qua.spine.runtime']
          if (pluginEntry?.error) {
            list.replaceChildren()
            detail.replaceChildren(el('p', 'qua-spine-error', `索引失败: ${pluginEntry.error}`))
            return
          }
          const data = isSpineIndex(pluginEntry?.data) ? pluginEntry.data : undefined
          const allSkeletons = data?.skeletons ?? []
          const query = filterText.trim().toLocaleLowerCase()
          const skeletons = query
            ? allSkeletons.filter(item => `${item.name} ${item.atlasPath} ${item.skeletonPath ?? ''}`.toLocaleLowerCase().includes(query))
            : allSkeletons
          if (!selectedAtlas || !skeletons.some(item => item.atlasPath === selectedAtlas)) {
            selectedAtlas = skeletons[0]?.atlasPath ?? ''
            selectedRegion = ''
          }

          const items: HTMLElement[] = []
          for (const item of skeletons) {
            const button = el('button', `qua-spine-item ${item.atlasPath === selectedAtlas ? 'is-selected' : ''}`)
            button.type = 'button'
            button.dataset.atlasPath = item.atlasPath
            button.append(
              el('span', 'qua-spine-item-title', item.name),
              el('span', 'qua-spine-item-sub', `${item.pages.length} pages · ${item.animations.length} anims`),
            )
            button.addEventListener('click', () => {
              selectedAtlas = item.atlasPath
              selectedRegion = ''
              render()
            })
            items.push(button)
          }
          list.replaceChildren(...items)
          const selected = skeletons.find(item => item.atlasPath === selectedAtlas)
          setStatus(allSkeletons.length ? `${allSkeletons.length} 个 Spine 骨骼` : '未索引到 Spine 资源')
          void renderDetail(selected, data)
        }

        search.addEventListener('input', () => {
          filterText = search.value
          render()
        })

        return {
          update(nextProject: EditorProject) {
            project = nextProject
            render()
          },
          revealSource(location: EditorSourceLocation | undefined) {
            if (!location || !project)
              return
            const data = isSpineIndex(project.plugins?.['qua.spine.runtime']?.data)
              ? project.plugins?.['qua.spine.runtime']?.data as SpineEditorIndex
              : undefined
            if (!data?.skeletons.length)
              return
            const matched = data.skeletons.find(item =>
              item.atlasPath === location.path
              || item.skeletonPath === location.path
              || item.pages.some(page => page.path === location.path),
            )
            if (matched) {
              selectedAtlas = matched.atlasPath
              selectedRegion = ''
              render()
            }
          },
          setVisible(nextVisible: boolean) {
            visible = nextVisible
            if (!visible)
              releaseCanvases()
            else if (project)
              render()
          },
          dispose() {
            renderToken++
            releaseCanvases()
            host.replaceChildren()
          },
        }
      },
    },
  ],
}

export default spineEditorPlugin
