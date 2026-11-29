import type { QuiNode } from '@quajs/quaui'
import { Button, Column, Image, Panel, Scroll, Text } from '@quajs/quaui'

export function createBenchmarkMenu(sections: readonly { id: number, title: string, poster: string }[]): QuiNode {
  const menu = (
    <Scroll id="menu" width={640} height={480}>
      <Column>
        {sections.map(section => (
          <Panel key={section.id} class={`card${section.id}`}>
            <Text>{section.title}</Text>
            <Image class="poster" src={section.poster} width={96} height={64} />
            <Button id={`open-section-${section.id}`} onClick="open">Open</Button>
          </Panel>
        ))}
      </Column>
    </Scroll>
  )
  if (!menu)
    throw new Error('Expected a Scroll root for the TSX benchmark')
  return menu
}
