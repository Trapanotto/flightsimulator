// In-browser trace. Delay delivery of decoded, cached meshes; sampling
// starts at the end of each real frame. Never alter a camera or building.
export function traceCity(buildings, sky) {
  const frames = [],
    loads = []
  const ids = new WeakMap()
  let n = 0
  const receive = buildings.receive.bind(buildings)
  buildings.receive = (m) => {
    if (!m.vertices || !m.count) return receive(m)
    const id = n++,
      delay = (id % 5) * 110 + 95,
      start = performance.now()
    setTimeout(() => {
      receive(m)
      const t = buildings.tiles.get(m.url)
      if (!t) return
      ids.set(t, { index: id, previous: 0, shadow: 0, mirror: 0 })
      loads.push({
        id,
        count: t.buildings,
        distance: Math.round(Math.hypot(...t.mid)),
        delay,
        ms: Math.round(performance.now() - start),
        intro: Math.round(t.intro),
      })
    }, delay)
  }
  const start = performance.now()
  let shadow,
    mirror,
    last = start
  window.frameStats = () => {
    const stamp = performance.now()
    if (stamp - start > 13000) return
    const a = sky.sunMaps.maps[0].time,
      b = sky.mirror.stamp
    let step = 0,
      shade = 0,
      water = 0,
      active = 0
    for (const t of buildings.tiles.values()) {
      const st = ids.get(t)
      if (!st || t.intro <= 1460) continue
      if (t.reveal > 0.003 && t.reveal < 0.997) active++
      step = Math.max(step, Math.abs(t.reveal - st.previous))
      st.previous = t.reveal
      if (a !== shadow) {
        shade = Math.max(shade, Math.abs(t.reveal - st.shadow))
        st.shadow = t.reveal
      }
      if (b !== mirror) {
        water = Math.max(water, Math.abs(t.reveal - st.mirror))
        st.mirror = t.reveal
      }
    }
    frames.push([
      +(stamp - start).toFixed(2),
      +(stamp - last).toFixed(2),
      loads.length,
      active,
      Math.round(step * 10000),
      Math.round(shade * 10000),
      Math.round(water * 10000),
      Number(a !== shadow),
      Number(b !== mirror),
    ])
    last = stamp
    shadow = a
    mirror = b
  }
  window.readTrace = () => {
    const list = frames.filter((v) => v[3] > 0)
    const ms = list.map((v) => v[1]).sort((a, b) => a - b)
    const peak = (i) => Math.max(...list.map((v) => v[i])) / 10000
    const total = (i) => list.reduce((n, v) => n + v[i], 0)
    const summary = {
      frames: list.length,
      tiles: loads.length,
      nearby: loads.filter((v) => v.intro > 1460).length,
      ms50: ms[Math.floor(ms.length * 0.5)],
      ms95: ms[Math.floor(ms.length * 0.95)],
      maxStep: peak(4),
      maxShadow: peak(5),
      maxMirror: peak(6),
      shadowUpdates: total(7),
      mirrorUpdates: total(8),
    }
    return { summary, loads, frames }
  }
}
