import type { AssetType, QuaAssets } from '@quajs/assets'
import type { WebAssetTargetPackageId, WebAssetUrlState } from './assets'
import { bindWebVideoElementSource, WebAssetUrlHandle } from './assets'

/** Asset URLs one rendered set of layers uses. Every render releases and binds them again. */
export class WebLayerAssets {
  private readonly handles: Array<{ handle: WebAssetUrlHandle, silent: boolean }> = []

  constructor(private readonly getAssets: () => QuaAssets | undefined) {}

  readonly bindAssetUrl = (
    element: HTMLImageElement | HTMLVideoElement | HTMLAudioElement,
    type: AssetType,
    name: string | undefined,
    attribute: 'src' | 'poster' = 'src',
    targetPackageId?: WebAssetTargetPackageId,
  ): void => {
    this.track(type, name, (state) => {
      if (element instanceof HTMLVideoElement && attribute === 'src') {
        void bindWebVideoElementSource(element, state.url)
        if (!state.url && state.error)
          element.dispatchEvent(new Event('error'))
        return
      }
      if (state.url) {
        element.setAttribute(attribute, state.url)
      }
      else {
        element.removeAttribute(attribute)
        if (state.error && attribute === 'src')
          element.dispatchEvent(new Event('error'))
      }
    }, targetPackageId, false)
  }

  /**
   * The watcher owns its element, which may outlive this subscription: every
   * render replaces the subscription, and must not clear what is still shown.
   */
  readonly watchAssetUrl = (
    type: AssetType,
    name: string | undefined,
    onChange: (state: Readonly<WebAssetUrlState>) => void,
    targetPackageId?: WebAssetTargetPackageId,
  ): () => void => this.track(type, name, onChange, targetPackageId, true)

  release(): void {
    for (const { handle, silent } of this.handles.splice(0))
      handle.dispose({ defer: true, silent })
  }

  private track(
    type: AssetType,
    name: string | undefined,
    onChange: (state: Readonly<WebAssetUrlState>) => void,
    targetPackageId: WebAssetTargetPackageId | undefined,
    silent: boolean,
  ): () => void {
    const handle = new WebAssetUrlHandle({
      getAssets: this.getAssets,
      getType: () => type,
      getName: () => name,
      getTargetPackageId: () => targetPackageId,
      onChange,
    })
    const tracked = { handle, silent }
    this.handles.push(tracked)
    void handle.load()
    return () => {
      handle.dispose({ defer: true, silent })
      const index = this.handles.indexOf(tracked)
      if (index >= 0)
        this.handles.splice(index, 1)
    }
  }
}
