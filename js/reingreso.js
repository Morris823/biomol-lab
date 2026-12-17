// ============================================================
// REINGRESO — llega la nueva muestra con el MISMO código de tubo
// ============================================================
// Pasa pocas veces, pero pasa: se pidió nueva muestra y el tubo nuevo llega con el
// mismo código que el primero. Cuando recepción escanea ese código y la recepción
// anterior fue de otro día, si alguna prueba del tubo estaba en "nueva muestra"
// (o en Genotipo VIH se había pedido nueva muestra), se cierra ese ciclo:
//   · nuevas_muestras.llego_en  -> la prueba deja de estar en "Nueva muestra" y queda Sin validar
//   · reprocesos.cerrado_en     -> el reproceso viejo ya no la deja en "Reproceso"
//   · revisión de pendientes    -> vuelve a "pendiente"
//   · Genotipo VIH              -> vuelve a "Esperando CV" (se borra la CV y el resultado del
//     intento anterior; sus posiciones de corrida quedan como "muestra anterior")
// Devuelve los nombres cortos de las pruebas que volvieron a entrar.
const NOTA_MUESTRA_ANTERIOR = 'Muestra anterior: llegó nueva muestra con el mismo código';

async function reingresarNuevaMuestra(nro, pruebas) {
  const ods = [...new Set((pruebas || []).map(p => p.od_id).filter(Boolean))];
  if (!ods.length) return [];
  const ahora = new Date().toISOString();
  const [{ data: nms }, { data: gvs }] = await Promise.all([
    sb.from('nuevas_muestras').select('id,od_id,llego_en').in('od_id', ods),
    sb.from('genotipo_vih').select('*').in('od_id', ods),
  ]);
  const nmAbiertas = (nms || []).filter(n => !n.llego_en);
  const enNM = new Set([...nmAbiertas.map(n => n.od_id), ...pruebas.filter(p => p.estado === 'nueva-muestra').map(p => p.od_id)]);
  const gvReing = (gvs || []).filter(g => enNM.has(g.od_id) || (g.nueva_muestra_fecha && !g.vinculo_od));
  gvReing.forEach(g => enNM.add(g.od_id));
  if (!enNM.size) return [];
  const odsR = [...enNM];

  if (nmAbiertas.length) {
    const { error } = await sb.from('nuevas_muestras').update({ llego_en: ahora, llego_por: currentUser }).in('id', nmAbiertas.map(n => n.id));
    if (error) { toast('Falta correr reingreso_nueva_muestra.sql en Supabase: ' + error.message, 'err'); return []; }
  }
  await sb.from('reprocesos').update({ cerrado_en: ahora }).in('od_id', odsR).is('cerrado_en', null);
  await sb.from('seguimiento_manuales').update({ estado: 'pendiente' }).in('od_id', odsR).eq('estado', 'nueva-muestra');

  // Genotipo VIH: vuelve a esperar la CV para evaluar si la nueva muestra se puede procesar
  for (const g of gvReing) {
    const antes = [g.estado === 'sin' ? 'no amplificó' : g.estado, g.cv_valor ? 'CV ' + g.cv_valor : null, g.nueva_muestra_fecha ? 'nueva muestra pedida ' + g.nueva_muestra_fecha : null].filter(Boolean).join(', ');
    const nota = `${hoyCO()}: llegó nueva muestra con el mismo código${antes ? ' (intento anterior: ' + antes + ')' : ''}.`;
    await sb.from('genotipo_vih').update({
      estado: null, cv_valor: null, cv_num: null, cv_fecha: null,
      nueva_muestra_fecha: null, nueva_muestra_por: null, aviso_nueva: false,
      notas: g.notas ? g.notas + '\n' + nota : nota,
      actualizado_por: currentUser, updated_at: ahora,
    }).eq('od_id', g.od_id);
    await sb.from('genotipo_posiciones').update({ repetida: true, nota: NOTA_MUESTRA_ANTERIOR }).eq('od_id', g.od_id).eq('repetida', false);
  }
  if (gvReing.length && typeof gvCargar === 'function' && typeof gvDatos !== 'undefined' && gvDatos.size) gvCargar().catch(() => {});

  return [...new Set(pruebas.filter(p => enNM.has(p.od_id)).map(p => nombreCorto(p.estudio_nombre, p.estudio_codigo)))];
}
