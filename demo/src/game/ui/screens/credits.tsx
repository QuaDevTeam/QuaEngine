/** @jsxImportSource @quajs/quaui */
import type { DemoAppView } from '../app'
import { Backdrop, Button, Column, Panel, Row, Stack, Text, ui } from '@quajs/quaui'
import { demoPanelRect } from '../../ui-presentation'

const credits = [
  { id: 'team', label: '制作团队', value: 'QuaDevTeam' },
  { id: 'engine', label: '游戏引擎', value: 'QuaEngine' },
  ...(import.meta.env.QUA_DEMO_VOICED ? [{ id: 'voice', label: '日语配音', value: 'Built with Fish Audio' }] : []),
  ...(import.meta.env.QUA_DEMO_TITLE_MUSIC ? [{ id: 'score', label: '配乐渲染', value: 'Oxitone' }] : []),
  { id: 'fonts', label: '界面字体', value: 'Noto Serif SC · Noto Sans CJK SC' },
]

export function CreditsPanel({ view }: { view: DemoAppView }) {
  const title = view.t('ui.title.credits')
  const rowHeight = 68
  const listHeight = rowHeight * credits.length
  const panel = demoPanelRect(864, 232 + listHeight, false)
  const left = panel.x + 53
  const width = panel.width - 106
  return (
    <Stack class="system-overlay">
      <Backdrop id="native-credits-backdrop" class="system-backdrop" onDismiss={ui.close('credits')} />
      <Panel id="native-credits-panel" class="credits-panel" role="dialog" ariaLabel={title} modal {...panel}>
        <Text id="native-credits-title" class="panel-title" role="heading" x={left} y={panel.y + 45} width={width - 72} height={54}>{title}</Text>
        <Text class="panel-subtitle" x={left} y={panel.y + 111} width={width} height={31}>{view.title}</Text>
        <Button id="native-credits-close" class="parity-close" ariaLabel="关闭" autoFocus x={left + width - 52} y={panel.y + 45} width={52} height={52} onClick={ui.close('credits')}>×</Button>
        <Panel class="parity-divider" x={left} y={panel.y + 168} width={width} height={1} />
        <Column id="native-credits-list" x={left} y={panel.y + 192} width={width} height={listHeight}>
          {credits.map(({ id, label, value }) => (
            <Row key={id} width={width} height={rowHeight}>
              <Text class="credits-label" width={192} height={rowHeight}>{label}</Text>
              <Text id={`native-credits-${id}`} class="credits-value" width={width - 192} height={rowHeight}>{value}</Text>
            </Row>
          ))}
        </Column>
      </Panel>
    </Stack>
  )
}
