/** @jsxImportSource @quajs/quaui */
import { Backdrop, Box, Image, Stack, ui } from '@quajs/quaui'
import { TITLE_BACKGROUND } from '../../config'

export function TitleSurface({ videoTitle }: { videoTitle?: boolean }) {
  return (
    <Stack id="native-title-surface" class="title-surface">
      <Backdrop id="native-title-input-blocker" class="title-input-blocker" onDismiss={ui.block('title')} />
      {!videoTitle && <Image id="native-title-background" class="title-background" src={TITLE_BACKGROUND} />}
      <Box id="native-title-linear-scrim" class="title-linear-scrim" />
    </Stack>
  )
}
