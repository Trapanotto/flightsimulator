import { add, basis, clamp, damp, mul, orient, sub } from '../engine/math.js'
import { follow } from '../flight/follow-camera.js'

/**
 * Compute the active camera frame for flight, cockpit, walk, cabin, jump, escort,
 * inspection, and cinematic showcase views.
 * @param {any} ctx
 * @param {number} aspect
 * @param {number} dt
 */
export function computeActiveCamera(ctx, aspect, dt) {
  const { app, keys, world, buildings, lights, settings } = ctx
  const f = app.flight
  const a = f.spec
  const size = Math.max(a.length, a.span * 0.82)
  const dir = f.attitude ?? basis(f.heading, f.pitch, f.roll)
  if (f.wreck && !app.walk) return { dir, cam: f.wreck.camera(aspect) }
  if (app.walk) {
    const person = app.walk
    const seconds = app.state === 'flight' ? dt : 0
    if (person.transfer) {
      const transit = person.transfer
      const frame = transit.step(f, seconds)
      const boardingMod = ctx.getBoarding()
      const cam = boardingMod.boardingCamera(f, dir, frame, aspect)
      person.inside = frame[0] > (a.id === 'sport' ? -0.624 : -0.535)
      if (transit.done) {
        ctx.moveTo(
          transit.target,
          transit.to === 'walk'
            ? a.id === 'sport'
              ? 'E  Pilotentür   ·   I  Kabine   ·   U  Pilotensitz'
              : 'E  Tür und Treppe   ·   I  Kabine   ·   U  Pilotensitz'
            : transit.to === 'cabin'
              ? 'WASD  Kabine   ·   I  Zum Sitz'
              : 'Zurück im Cockpit',
        )
        if (!transit.target) {
          const c = ctx.ensureCockpit()
          if (c)
            return {
              cam: c.camera(f, dir, aspect, ctx.zoom, ctx.yaw, ctx.tilt, dt, settings),
              dir,
            }
        }
      }
      return { cam, dir }
    }
    const boardingMod = ctx.getBoarding()
    if (boardingMod && ctx.hasBoarding(f)) boardingMod.moveHatch(f, seconds)
    if (person.kind !== 'jump' || person.landed)
      ctx.yaw += (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))) * seconds * 1.79
    ctx.tilt = clamp(
      ctx.tilt + (Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'))) * seconds * 1.3,
      -1.48,
      1.37,
    )
    if (person.kind === 'jump')
      return {
        dir,
        cam: person.camera(
          world,
          keys,
          ctx.yaw,
          ctx.tilt,
          ctx.zoom,
          aspect,
          seconds,
          ctx.footObstacles,
        ),
      }
    if (person.kind === 'walk') {
      const from = person.camera(f, world, ctx.yaw, ctx.tilt, ctx.zoom, aspect).pos
      from[1] -= 0.78
      ctx.footObstacles.prepare(world, buildings, lights, from, null, settings.buildings)
      person.move(keys, ctx.yaw, seconds, (dx, dz) =>
        ctx.footObstacles.walking(from, add(from, orient(basis(f.heading), [dx, 0, dz]))),
      )
    } else person.move(keys, ctx.yaw, seconds)
    return {
      dir,
      cam: person.camera(f, person.kind === 'cabin' ? dir : world, ctx.yaw, ctx.tilt, ctx.zoom, aspect),
    }
  }
  ctx.camPitch = damp(ctx.camPitch, f.pitch, 5, dt)
  app.follow = follow(app.follow, dir, dt)
  if (app.view === 1) {
    const c = ctx.ensureCockpit()
    if (c) return { cam: c.camera(f, dir, aspect, ctx.zoom, ctx.yaw, ctx.tilt, dt, settings), dir }
  }
  if (app.view === 6) {
    const showcase = ctx.ensureShowcase()
    if (showcase) {
      const elapsed = app.still ? 0 : (ctx.now - app.shotStart) * 0.57
      const { cam } = showcase.camera(f, aspect, ctx.zoom, ctx.yaw, ctx.tilt, elapsed)
      cam.pos[1] = Math.max(cam.pos[1], (world.elevation(cam.pos)?.h ?? f.ground) + 0.68)
      return { cam, dir }
    }
  }
  if (app.view === 5) {
    const inspectionMod = ctx.ensureInspection()
    if (inspectionMod)
      return {
        cam: inspectionMod.inspectCamera(
          f,
          dir,
          app.detail,
          aspect,
          ctx.zoom,
          ctx.yaw,
          ctx.tilt,
          world,
        ),
        dir,
      }
  }
  if (app.view === 4) {
    const tan = 0.302
    const distance = (Math.max(53, size * 3.2) * ctx.zoom) / Math.min(1, aspect / 1.37)
    const angle = Math.min(0.362, aspect * 0.207)
    const cam = /** @type {any} */ ({
      ...basis(
        f.heading + Math.PI + angle + ctx.yaw,
        clamp(-0.137 - 0.51 * ctx.camPitch + ctx.tilt, -1.45, 1.4),
      ),
      tan,
      aspect,
    })
    const focus = add(mul(cam.r, 0.305 * aspect * tan * distance), mul(cam.u, -0.026 * distance))
    cam.pos = sub(sub(f.pos, mul(cam.f, distance)), focus)
    cam.pos[1] = Math.max(cam.pos[1], (world.elevation(cam.pos)?.h ?? f.ground) + 1.6)
    return { cam, dir }
  }
  if (app.view !== 0) {
    const local = basis(ctx.yaw, ctx.tilt + (app.spot.look ?? -0.045))
    const cam = {
      r: orient(dir, local.r),
      u: orient(dir, local.u),
      f: orient(dir, local.f),
      aspect,
      tan: 0.518 * ctx.zoom,
    }
    cam.pos = add(f.pos, add(mul(dir.u, a.length * 0.083), mul(dir.f, a.length * 0.149)))
    return { cam, dir }
  }
  const look = basis(ctx.yaw, ctx.tilt - 0.17)
  const cam = {
    r: orient(app.follow, look.r),
    u: orient(app.follow, look.u),
    f: orient(app.follow, look.f),
    aspect,
    tan: 0.483,
  }
  const distance = (Math.max(a.span * 0.93, size * 0.87) * ctx.zoom * 1.73) / Math.min(1, aspect / 1.36)
  cam.pos = sub(f.pos, add(mul(cam.f, distance), mul(cam.u, -0.079 * distance)))
  cam.pos[1] = Math.max(f.ground + 1, cam.pos[1])
  return { cam, dir }
}

/**
 * Prevent the camera from dipping below the visible terrain surface without
 * mutating the simulated aircraft position.
 * @param {any} cam
 * @param {number} ground
 * @param {any} world
 */
export function clampCameraToTerrain(cam, ground, world) {
  if (cam.pos[1] - ground < 65) {
    const surface = world.visibleSurface(cam.pos)
    if (surface && surface.h + 0.14 > cam.pos[1]) {
      cam.pos = [cam.pos[0], surface.h + 0.14, cam.pos[2]]
    }
  }
  return cam
}
