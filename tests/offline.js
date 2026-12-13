// For replay on this machine with a previously warmed, test-only profile.
// Chromium can read its HTTP cache. Every non-loopback cache miss fails
// locally, including requests from workers. No external connections.
export const cached = process.env.CACHE_ONLY === '1' || process.argv.includes('--profile')
export const offline = cached
  ? {
      proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' },
      args: [
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--disable-background-networking',
      ],
    }
  : {}
