export const photoURL = (z, x, y, layer = 'swissimage') =>
  'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.' +
  layer +
  '/default/current/4326/' +
  z +
  '/' +
  x +
  '/' +
  y +
  '.jpeg'
