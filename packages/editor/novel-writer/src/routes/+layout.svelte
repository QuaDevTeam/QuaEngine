<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Toaster } from '#lib/components/ui/sonner/index.js'
  import '../app.css'

  let { children }: { children?: Snippet } = $props()
</script>

{@render children?.()}
<Toaster position="top-right" />
