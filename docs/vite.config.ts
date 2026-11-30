import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { svedocsPreprocess, svedocsSvelteExtensions } from 'svedocs/svelte';
import { svedocs } from 'svedocs/vite';
import { defineConfig } from 'vite';
import config from './svedocs.config.ts';

export default defineConfig({
  plugins: [
    svedocs({
      config,
      theme: {
        components: {
          Navbar: '#lib/theme/Navbar.svelte',
          Footer: '#lib/theme/Footer.svelte',
          Sidebar: '#lib/theme/Sidebar.svelte',
          DocsShell: '#lib/theme/DocsShell.svelte',
          Error: '#lib/theme/Error.svelte'
        }
      }
    }),
    tailwindcss(),
    sveltekit({
      adapter: adapter(),
      extensions: svedocsSvelteExtensions,
      preprocess: [vitePreprocess(), svedocsPreprocess()],
      // A copied 404.html can be served at any depth by Workers Assets.
      // Its styles and hydration chunks must resolve from the site root.
      paths: { relative: false },
      prerender: { handleHttpError: 'fail' }
    })
  ],
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true }
});
