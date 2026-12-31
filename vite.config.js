import { defineConfig } from 'vite'

// Test servers inject different modules. Keep their optimizer caches away
// from the live simulator so a test cannot trigger a reload during a flight.
const browserTest = process.argv[1]?.replaceAll('\\', '/').match(/\/tests\/([a-z-]+)\.js$/)

export default defineConfig({
  cacheDir: browserTest ? 'node_modules/.vite-test-' + browserTest[1] : 'node_modules/.vite',
  server: { watch: { ignored: ['**/.playwright/**'] } },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'boot-core',
              priority: 20,
              test: /\/src\/(core\/|engine\/(gl|math|pacing|upload-budget|valley-floor)\.js|flight\/(data|approach|departures|airport-spots|follow-camera|flight-controls|gamepad|performance|preview-coverage)\.js|aircraft\/switch-defs\.js|world\/(apron-layout|cliff-mesh|geo-stream|photo-url|quantized|runway-data|tile-cache|fine-photos|world)\.js|ui\/(icons|load-progress|settings-store|startup|touch-text|flight-menu|departure-picker|ui)\.js)/,
            },
          ],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['draco3d/draco_decoder_nodejs.js', '@mapbox/vector-tile', 'earcut', 'pbf'],
  },
})
