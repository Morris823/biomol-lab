// ============================================================
// FESTIVOS DE COLOMBIA — calculados para cualquier año
// ============================================================
// Así no hay que actualizar listas cada año:
//  · Fijos: 1 ene, 1 may, 20 jul, 7 ago, 8 dic, 25 dic.
//  · Ley Emiliani (Ley 51 de 1983), se pasan al lunes siguiente: Reyes (6 ene),
//    San José (19 mar), San Pedro y San Pablo (29 jun), Asunción (15 ago),
//    Diversidad étnica y cultural (12 oct), Todos los Santos (1 nov),
//    Independencia de Cartagena (11 nov) y, desde 2026, Virgen de Chiquinquirá
//    (9 jul, Ley 2578 de 2026).
//  · Según la Pascua: Jueves y Viernes Santo, y al lunes: Ascensión (+43),
//    Corpus Christi (+64) y Sagrado Corazón (+71).
// Si el Congreso crea o cambia un festivo, se ajusta aquí y todo el gestor lo toma.
// ============================================================
const _festivosCache = new Map();

function pascuaCO(y) {   // domingo de Pascua (algoritmo gregoriano de Meeus)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, mes - 1, dia));
}

function festivosCO(y) {
  if (_festivosCache.has(y)) return _festivosCache.get(y);
  const iso = d => d.toISOString().slice(0, 10), set = new Set();
  const fijo = (m, d) => set.add(iso(new Date(Date.UTC(y, m - 1, d))));
  const alLunes = (m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + (8 - t.getUTCDay()) % 7); set.add(iso(t)); };
  const pascua = pascuaCO(y);
  const desdePascua = n => { const t = new Date(pascua); t.setUTCDate(t.getUTCDate() + n); set.add(iso(t)); };
  [[1, 1], [5, 1], [7, 20], [8, 7], [12, 8], [12, 25]].forEach(([m, d]) => fijo(m, d));
  [[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].forEach(([m, d]) => alLunes(m, d));
  if (y >= 2026) alLunes(7, 9);   // Virgen de Chiquinquirá (Ley 2578 de 2026)
  [-3, -2, 43, 64, 71].forEach(desdePascua);
  _festivosCache.set(y, set);
  return set;
}

const esFestivoCO = isoFecha => festivosCO(+String(isoFecha).slice(0, 4)).has(String(isoFecha).slice(0, 10));
