// Sea-level pressure in hPa for each weather preset. The tower reports it
// as QNH and the altimeters measure it, so both always agree.
const presets = [1024, 1020, 1015, 1008, 1013, 1002, 1009]
export const standard = 1013
export const seaLevelPressure = (weather) => presets[weather ?? 0] ?? standard

// An altimeter set to the wrong pressure is off by about 27 ft per hPa.
export const indicatedAltitude = (feet, setting, qnh) => feet + 27 * (setting - qnh)
