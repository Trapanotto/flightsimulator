// Loads the production build under the Pages path, starts a flight and checks that it runs.
// Usage: node tests/smoke.ts [--shots <dir>] [--url <url>] [--dist <dir>]
// CI=1 renders in software (SwiftShader) and without the swisstopo servers, so that a run
// depends neither on a GPU nor on the network.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (name: string) => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}
const base = '/flightsimulator/'
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url!, 'http://x').pathname))
  try {
    if (!path.startsWith(base)) throw Error('outside')
    const file = join(arg('--dist') ?? 'dist', path.slice(base.length) || 'index.html')
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const url = arg('--url') ?? `http://127.0.0.1:${(server.address() as { port: number }).port}${base}`

const ci = !!process.env.CI
const browser = await chromium.launch({
  channel: ci ? undefined : 'msedge',
  args: ci
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
})
const shots = arg('--shots')
const timeout = ci ? 90000 : 40000
const cases = [
  { name: 'desktop', viewport: ci ? { width: 800, height: 450 } : { width: 1280, height: 720 } },
  { name: 'phone', viewport: { width: 390, height: ci ? 600 : 844 }, hasTouch: true, isMobile: true },
]
let failed = false
async function run({ name, ...options }: (typeof cases)[number]) {
  const context = await browser.newContext(options)
  if (ci) await context.route(/geo\.admin\.ch/, (route) => route.abort())
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text())
  })
  try {
    const begin = Date.now()
    await page.goto(url, { timeout, waitUntil: 'domcontentloaded' })
    await page.waitForFunction('window.tfs?.info.shown', undefined, { timeout })
    const steps: number[] = []
    const mark = () => steps.push(Date.now() - begin)
    mark()
    if (shots) await page.screenshot({ path: join(shots, name + '-menu.png') })
    await page.getByRole('button', { name: 'Nächster Ort' }).click({ timeout })
    await page.getByRole('heading', { name: 'Matterhorn' }).waitFor({ timeout })
    await page.getByRole('button', { name: 'Fliegen' }).click({ timeout })
    mark()
    await page.waitForFunction('window.tfs.info.screen === "flight"', undefined, { timeout })
    mark()
    const a = (await page.evaluate('[...window.tfs.info.state.pos]')) as number[]
    // Slow machines simulate slower than real time: wait for the distance, not for the clock.
    await page.waitForFunction(
      ([x, z]) => {
        const p = (window as unknown as { tfs: { info: { state: { pos: number[] } } } }).tfs.info.state
          .pos
        return Math.hypot(p[0] - x, p[2] - z) > 100
      },
      [a[0], a[2]],
      { timeout },
    )
    mark()
    const info = (await page.evaluate(
      '(({screen,tier,fps,state})=>({screen,tier,fps,pos:[...state.pos],speed:state.airspeed}))(window.tfs.info)',
    )) as { screen: string; tier: number; fps: number; pos: number[]; speed: number }
    if (shots) await page.screenshot({ path: join(shots, name + '-flight.png') })
    const moved = Math.hypot(info.pos[0] - a[0], info.pos[2] - a[2])
    if (!info.pos.every(Number.isFinite) || info.screen !== 'flight')
      errors.push('Flight does not progress: ' + JSON.stringify(info))
    console.log(name, { steps, moved: Math.round(moved), ...info, errors })
  } catch (e) {
    errors.push(String(e))
    console.log(name, errors)
  }
  failed ||= errors.length > 0
  await context.close()
}
// Software rendering in CI needs all cores for one page.
if (ci) for (const c of cases) await run(c)
else await Promise.all(cases.map(run))
await browser.close()
server.close()
process.exit(failed ? 1 : 0)
