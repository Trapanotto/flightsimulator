import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'

/** Lets the browser fetch the terrain worker together with the main script instead of after it. */
const preloadWorker = {
  name: 'preload-worker',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (_html, { bundle }) =>
      Object.keys(bundle ?? {})
        .filter((name) => name.includes('terrain.worker'))
        .map((name) => ({
          tag: 'link',
          attrs: { rel: 'modulepreload', href: './' + name },
          injectTo: 'head',
        })),
  },
}

/** Names the baked data in the page, so that the service worker notices a new bake by itself. */
const dataVersion = {
  name: 'data-version',
  apply: 'build',
  transformIndexHtml() {
    const hash = createHash('sha256')
    const files = readdirSync('public/h', { recursive: true })
    for (const name of [...files.filter((f) => f.endsWith('.bin')).sort(), '../overview.webp'])
      hash.update(name).update(readFileSync(join('public/h', name)))
    const content = hash.digest('hex').slice(0, 12)
    return [{ tag: 'meta', attrs: { name: 'data-version', content }, injectTo: 'head' }]
  },
}

export default defineConfig({
  base: './',
  plugins: [preloadWorker, dataVersion],
  server: { watch: { ignored: ['**/.playwright/**', '**/docs/**', '**/public/h/**'] } },
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  worker: { format: 'es' },
})
