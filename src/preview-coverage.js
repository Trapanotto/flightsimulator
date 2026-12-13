// Measure the current quadtree after selection. A parent drawn while its
// children stream is not the requested level of detail. Siblings outside
// the frustum can still hold up the handover to the visible children.
export function previewCoverage(world, lod, now) {
  let required = 0,
    terrain = 0,
    images = 0,
    textured = 0,
    settled = 0
  const visit = (tile, sibling = false) => {
    if (tile.shadowOnly && !sibling) return
    required++
    if (tile.gpu) terrain++
    if (tile.shadowOnly) return
    if (tile.children?.length) {
      for (const child of tile.children) visit(child, true)
    } else {
      images++
      if (tile.tex) {
        textured++
        if (tile.drawn != null && now - Math.max(tile.drawn, tile.photoTime) >= 460) settled++
      }
    }
  }
  for (const root of world.roots) visit(root)
  const ground = required > 0 && required === terrain && lod >= 10
  const ready =
    ground &&
    images > 0 &&
    images === settled &&
    world.drawList.length === images &&
    world.missingImages === 0
  const fraction = (terrain + textured + settled * 0.25) / Math.max(1, required + images * 1.25)
  return { required, terrain, images, textured, settled, fraction, ground, ready }
}
