import { defineConfig } from 'vite'

// Test servers inject different modules. Keep their optimizer caches away
// from the live simulator so a test cannot trigger a reload during a flight.
const browserTest = process.argv[1]?.replaceAll('\\', '/').match(/\/tests\/([a-z-]+)\.js$/)

export default defineConfig({
  cacheDir: browserTest ? 'node_modules/.vite-test-' + browserTest[1] : 'node_modules/.vite',
  server: { watch: { ignored: ['**/.playwright/**'] } },
  build: {
    rolldownOptions: {
      output: {},
    },
  },
  optimizeDeps: {
    include: ['draco3d/draco_decoder_nodejs.js', '@mapbox/vector-tile', 'earcut', 'pbf'],
  },
})
