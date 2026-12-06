import type {
  EditorPlugin,
  EditorPluginContext,
  EditorPluginPanel,
  EditorProject,
  EditorSourceLocation,
} from '@quajs/editor-core'
import type { Live2DEditorIndex, Live2DIndexedModel } from './indexer.js'

const MODEL_SOURCE_PATTERN = /\.(?:model3\.json|moc3|(?:exp3|motion3|physics3|cdi3)\.json)$/i

function isLive2DIndex(value: unknown): value is Live2DEditorIndex {
  return (
    value !== null
    && typeof value === 'object'
    && (value as Live2DEditorIndex).version === 1
    && Array.isArray((value as Live2DEditorIndex).models)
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

function modelSnippet(model: Live2DIndexedModel): string {
  const id = escapeSingleQuoted(model.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'character')
  const asset = escapeSingleQuoted(model.path.replace(/^assets\//, ''))
  return `@ShowLive2D('${id}', '${asset}', { xPercent: 50, yPercent: 100, height: 920 })`
}

function bindSnippet(model: Live2DIndexedModel): string {
  const id = escapeSingleQuoted(model.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'character')
  const asset = escapeSingleQuoted(model.path.replace(/^assets\//, ''))
  return `@BindCharacterLive2D('${id}', '${asset}')`
}

export const live2dEditorPlugin: EditorPlugin = {
  id: 'qua.live2d.runtime',
  apiVersion: 1,
  panels: [
    {
      id: 'live2d',
      title: 'Live2D',
      acceptsSource(project, location) {
        if (MODEL_SOURCE_PATTERN.test(location.path))
          return true
        const data = project.plugins?.['qua.live2d.runtime']?.data
        return isLive2DIndex(data) && data.usages.some(usage => usage.path === location.path)
      },
      mount(host: HTMLElement, context: EditorPluginContext): EditorPluginPanel {
        const root = el('div', 'qua-live2d-panel')
        const header = el('div', 'qua-live2d-header')
        const title = el('h2', 'qua-live2d-title', 'Live2D 模型总览')
        const search = el('input', 'qua-live2d-search')
        search.type = 'search'
        search.placeholder = '筛选 .model3.json 或名称...'
        header.append(title, search)

        const body = el('div', 'qua-live2d-body')
        const list = el('div', 'qua-live2d-list')
        const detail = el('div', 'qua-live2d-detail')
        body.append(list, detail)
        root.append(header, body)
        host.replaceChildren(root)

        const statusBadge = el('span', 'qua-live2d-status', 'Live2D Ready')
        context.mountStatus?.(statusBadge)

        let project: EditorProject | undefined
        let selectedPath = ''
        let filterText = ''
        let visible = true
        let renderToken = 0
        const activeImages: HTMLImageElement[] = []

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

        const releaseImages = () => {
          for (const img of activeImages.splice(0)) {
            img.removeAttribute('src')
          }
        }

        const renderDetail = async (model: Live2DIndexedModel | undefined, indexData: Live2DEditorIndex | undefined) => {
          const currentToken = ++renderToken
          releaseImages()
          if (!model) {
            detail.replaceChildren(el('p', 'qua-live2d-empty', '未在项目中发现 .model3.json 模型文件，或在左侧选择模型以查看贴图、表情与动作。'))
            return
          }
          const fragment = document.createDocumentFragment()

          const top = el('div', 'qua-live2d-detail-top')
          const heading = el('div')
          heading.append(
            el('h3', 'qua-live2d-model-name', model.name),
            el('div', 'qua-live2d-path', model.path),
          )
          const actions = el('div', 'qua-live2d-actions')
          const openBtn = el('button', 'qua-live2d-btn', '打开 .model3.json')
          openBtn.type = 'button'
          openBtn.addEventListener('click', () => context.openSource({ path: model.path, line: 1, column: 1 }))
          const showBtn = el('button', 'qua-live2d-btn', '复制 @ShowLive2D')
          showBtn.type = 'button'
          showBtn.addEventListener('click', () => void copyText(modelSnippet(model), '@ShowLive2D'))
          const bindBtn = el('button', 'qua-live2d-btn', '复制 @BindCharacterLive2D')
          bindBtn.type = 'button'
          bindBtn.addEventListener('click', () => void copyText(bindSnippet(model), '@BindCharacterLive2D'))
          actions.append(openBtn, showBtn, bindBtn)
          top.append(heading, actions)
          fragment.append(top)

          const meta = el('div', 'qua-live2d-badges')
          meta.append(
            el('span', 'qua-live2d-badge', `Cubism v${model.version}`),
            el('span', `qua-live2d-badge ${model.mocExists ? 'is-ok' : 'is-warn'}`, model.mocExists ? `MOC3 就绪 (${model.mocFile})` : `缺少 MOC3 (${model.mocFile ?? '未声明'})`),
            el('span', 'qua-live2d-badge', `${model.textures.length} 贴图`),
            el('span', 'qua-live2d-badge', `${model.expressions.length} 表情`),
            el('span', 'qua-live2d-badge', `${model.motions.length} 动作组`),
          )
          if (model.physicsPath)
            meta.append(el('span', 'qua-live2d-badge', 'Physics3'))
          if (model.posePath)
            meta.append(el('span', 'qua-live2d-badge', 'Pose3'))
          if (model.displayInfoPath)
            meta.append(el('span', 'qua-live2d-badge', 'CDI3'))
          fragment.append(meta)

          const texSection = el('section', 'qua-live2d-section')
          texSection.append(el('h4', undefined, '纹理贴图'))
          if (model.textures.length === 0) {
            texSection.append(el('p', 'qua-live2d-muted', '未声明贴图引用'))
          }
          else {
            const grid = el('div', 'qua-live2d-textures')
            for (const tex of model.textures) {
              const card = el('div', 'qua-live2d-texture-card')
              const thumb = el('div', 'qua-live2d-texture-thumb')
              const caption = el('div', 'qua-live2d-texture-name', tex.relative)
              card.append(thumb, caption)
              grid.append(card)
              if (tex.exists && project?.root && visible) {
                const currentRoot = project.root
                void context.assetUrl(currentRoot, tex.path, false).then((url) => {
                  if (currentToken !== renderToken || !visible)
                    return
                  const img = document.createElement('img')
                  img.alt = tex.relative
                  img.src = url
                  activeImages.push(img)
                  thumb.replaceChildren(img)
                }).catch(() => {
                  if (currentToken === renderToken)
                    thumb.textContent = '贴图预览不可用'
                })
              }
              else {
                thumb.textContent = tex.exists ? '隐藏中' : '缺失贴图'
              }
            }
            texSection.append(grid)
          }
          fragment.append(texSection)

          const expSection = el('section', 'qua-live2d-section')
          expSection.append(el('h4', undefined, '表情 (.exp3.json)'))
          if (model.expressions.length === 0) {
            expSection.append(el('p', 'qua-live2d-muted', '无预设表情'))
          }
          else {
            const chips = el('div', 'qua-live2d-chips')
            for (const exp of model.expressions) {
              const chip = el('button', `qua-live2d-chip ${exp.exists ? '' : 'is-warn'}`, exp.name)
              chip.type = 'button'
              chip.title = `${exp.path}（点击复制 @SetLive2DExpression）`
              chip.addEventListener('click', () => {
                const target = escapeSingleQuoted(model.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'character')
                void copyText(`@SetLive2DExpression('${target}', '${escapeSingleQuoted(exp.name)}')`, `表情 ${exp.name}`)
              })
              chips.append(chip)
            }
            expSection.append(chips)
          }
          fragment.append(expSection)

          const motionSection = el('section', 'qua-live2d-section')
          motionSection.append(el('h4', undefined, '动作组 (.motion3.json)'))
          if (model.motions.length === 0) {
            motionSection.append(el('p', 'qua-live2d-muted', '无动作组'))
          }
          else {
            const chips = el('div', 'qua-live2d-chips')
            for (const motion of model.motions) {
              const chip = el('button', 'qua-live2d-chip', `${motion.group} (${motion.count})`)
              chip.type = 'button'
              chip.title = `点击复制 @PlayLive2DMotion('${motion.group}')`
              chip.addEventListener('click', () => {
                const target = escapeSingleQuoted(model.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'character')
                void copyText(`@PlayLive2DMotion('${target}', '${escapeSingleQuoted(motion.group)}')`, `动作 ${motion.group}`)
              })
              chips.append(chip)
            }
            motionSection.append(chips)
          }
          fragment.append(motionSection)

          if (model.groups.length > 0) {
            const groupSection = el('section', 'qua-live2d-section')
            groupSection.append(el('h4', undefined, '参数分组 (LipSync / EyeBlink)'))
            const ul = el('ul', 'qua-live2d-groups')
            for (const group of model.groups) {
              const li = el('li')
              li.textContent = `${group.name}: ${group.ids.join(', ') || '无'}`
              ul.append(li)
            }
            groupSection.append(ul)
            fragment.append(groupSection)
          }

          if (indexData?.usages.length) {
            const usageSection = el('section', 'qua-live2d-section')
            usageSection.append(el('h4', undefined, '脚本引用位置'))
            const usageList = el('div', 'qua-live2d-usages')
            for (const usage of indexData.usages.slice(0, 40)) {
              const item = el('button', 'qua-live2d-usage', `${usage.path}:${usage.line}  ${usage.symbol}`)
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
          const pluginEntry = project?.plugins?.['qua.live2d.runtime']
          if (pluginEntry?.error) {
            list.replaceChildren()
            detail.replaceChildren(el('p', 'qua-live2d-error', `索引失败: ${pluginEntry.error}`))
            return
          }
          const data = isLive2DIndex(pluginEntry?.data) ? pluginEntry.data : undefined
          const allModels = data?.models ?? []
          const query = filterText.trim().toLocaleLowerCase()
          const models = query
            ? allModels.filter(item => `${item.name} ${item.path}`.toLocaleLowerCase().includes(query))
            : allModels
          if (!selectedPath || !models.some(item => item.path === selectedPath))
            selectedPath = models[0]?.path ?? ''

          const items: HTMLElement[] = []
          for (const item of models) {
            const button = el('button', `qua-live2d-item ${item.path === selectedPath ? 'is-selected' : ''}`)
            button.type = 'button'
            button.dataset.modelPath = item.path
            button.append(
              el('span', 'qua-live2d-item-title', item.name),
              el('span', 'qua-live2d-item-sub', `${item.textures.length} tex · ${item.motions.length} motions`),
            )
            button.addEventListener('click', () => {
              selectedPath = item.path
              render()
            })
            items.push(button)
          }
          list.replaceChildren(...items)
          const selected = models.find(item => item.path === selectedPath)
          setStatus(allModels.length ? `${allModels.length} 个 Live2D 模型` : '未索引到 Live2D 模型')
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
            const data = isLive2DIndex(project.plugins?.['qua.live2d.runtime']?.data)
              ? project.plugins?.['qua.live2d.runtime']?.data as Live2DEditorIndex
              : undefined
            if (!data?.models.length)
              return
            const direct = data.models.find(item => item.path === location.path || item.mocPath === location.path || item.expressions.some(exp => exp.path === location.path))
            const dirPrefix = location.path.includes('/') ? location.path.slice(0, location.path.lastIndexOf('/')) : ''
            const matched = direct ?? data.models.find(item => item.directory && item.directory === dirPrefix)
            if (matched) {
              selectedPath = matched.path
              render()
            }
          },
          setVisible(nextVisible: boolean) {
            visible = nextVisible
            if (!visible)
              releaseImages()
            else if (project)
              render()
          },
          dispose() {
            renderToken++
            releaseImages()
            host.replaceChildren()
          },
        }
      },
    },
  ],
}

export default live2dEditorPlugin
