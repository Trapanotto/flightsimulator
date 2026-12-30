export const switches = [
  ['master', 'BATT', 'Batterie', '1'],
  ['fuel', 'FUEL', 'Kraftstoffventil', '2'],
  ['engine', 'ENG', 'Triebwerk', '3'],
  ['avionics', 'AVIO', 'Avionik', '4'],
  ['nav', 'NAV', 'Positionslichter', '5'],
  ['landing', 'LDG', 'Landescheinwerfer', '6'],
  ['panel', 'INST', 'Instrumentenlicht', '7'],
  ['parking', 'PARK', 'Parkbremse', '8'],
  ['gear', 'GEAR', 'Fahrwerk', 'G'],
  ['flaps', 'FLAP', 'Klappenstufe', 'F'],
]

export const keyCommands = Object.fromEntries(
  switches.map(([id, , , key]) => [(isNaN(+key) ? 'Key' : 'Digit') + key, id]),
)
