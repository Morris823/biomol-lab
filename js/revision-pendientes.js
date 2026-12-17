// ============================================================
// REVISIÓN DE PENDIENTES (separada: manuales / tb)
// ============================================================
let segFiltro = { manuales: 'activos', tb: 'activos' };
let segRows = { manuales: [], tb: [] };
// nro_muestra -> {nombre: 'MAT-20260101-001', veces: 1}  (la matrícula/corrida más reciente)
let enMatriculaGlobal = new Map();
let enCorridaTBGlobal = new Map();
let enRemisionGlobal = new Map();   // nro_muestra -> {nombre: código de remisión, veces}
const OBS_REMITIDA = 'Remitida a Colcan';
// Datos de tubos que están en la revisión pero NO en allMuestras (que solo trae estados
// activos). Sin esto, un tubo con ingreso salía sin paciente/prueba/sede, como si no
// tuviera ingreso, y al ir a hacer el ingreso manual decía que ya existía.
let segExtra = new Map();
const muestraSeg = nro => allMuestras.find(m => m.nro_muestra === nro) || segExtra.get(nro);

async function cargarSegExtra(nros) {
  const faltan = [...new Set((nros || []).filter(n => n && !allMuestras.some(m => m.nro_muestra === n)))];
  for (let i = 0; i < faltan.length; i += 100) {
    const {data, error} = await sb.from('v_muestras').select(COLS_MUESTRAS).in('nro_muestra', faltan.slice(i, i + 100));
    if (error) { console.error('Error cargando datos de revisión:', error); continue; }
    for (const m of (data || [])) if (!segExtra.has(m.nro_muestra)) segExtra.set(m.nro_muestra, m);
  }
}

// Antes se traían TODAS las posiciones sin filtro, y PostgREST corta en 1000 filas:
// por eso las muestras de matrículas viejas dejaban de decir "En matrícula". Ahora se
// consulta solo por los códigos que están en la lista de revisión, así no depende de
// la antigüedad de la matrícula y además se descarga muchísimo menos.
async function cargarGrupoGlobal(tabla, relacion, campoNombre, nros, conControles = true) {
  const mapa = new Map();
  const unicos = [...new Set((nros || []).filter(Boolean))];
  for (let i = 0; i < unicos.length; i += 100) {
    const chunk = unicos.slice(i, i + 100);
    let q = sb.from(tabla)
      .select(`nro_muestra,created_at,${relacion}(${campoNombre})`)
      .in('nro_muestra', chunk);
    if (conControles) q = q.eq('es_control', false);   // remision_posiciones no tiene controles
    const {data, error} = await q.order('created_at', {ascending: true});
    if (error) { console.error('Error cargando ' + tabla + ':', error); continue; }
    for (const p of (data || [])) {
      if (!p.nro_muestra) continue;
      const previo = mapa.get(p.nro_muestra);
      // Orden ascendente: la última que se procesa es la más reciente y es la que queda
      mapa.set(p.nro_muestra, {
        nombre: p[relacion]?.[campoNombre] || previo?.nombre || null,
        veces: (previo?.veces || 0) + 1
      });
    }
  }
  return mapa;
}

async function cargarEnMatriculaGlobal(nros) {
  enMatriculaGlobal = await cargarGrupoGlobal('matricula_posiciones', 'matriculas', 'mat_id', nros);
}

async function cargarEnRemisionGlobal(nros) {
  enRemisionGlobal = await cargarGrupoGlobal('remision_posiciones', 'remisiones', 'codigo_remision', nros, false);
}

async function cargarEnCorridaTBGlobal(nros) {
  enCorridaTBGlobal = await cargarGrupoGlobal('corrida_tb_posiciones', 'corridas_tb', 'corr_id', nros);
}

function chipSeg(el, val, area) {
  document.querySelectorAll(`[id^="seg-chip-"][id$="-${area}"]`).forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  segFiltro[area] = val;
  renderSegTabla(area);
}

async function cargarSeguimiento(area) {
  // Las validadas ya no se descargan: son historial que nadie consulta aquí y era lo
  // que más pesaba (crece todos los días). Se revisan solo pendientes y gestionadas.
  // Solo pendientes y gestionadas: las validadas y las que pasaron a nueva muestra salen de la lista
  const {data} = await sb.from('seguimiento_manuales')
    .select('*').eq('area', area).in('estado', SEG_ACTIVOS).order('fecha', { ascending: false });
  segRows[area] = data || [];

  // Verificar cuáles están validadas en BD aunque no estén en allMuestras.
  // Incluye las 'gestionado': si después de gestionarla la muestra se validó, el
  // validado manda (antes se quedaban en la lista para siempre).
  const pendientes = segRows[area].filter(r => r.estado !== 'validado');
  if (pendientes.length) {
    // Se cruza por la PRUEBA exacta (od_id, o tubo + nombre de prueba), no solo por tubo:
    // si un tubo tiene B27 validada y B57 pendiente, la B57 no debe salir como validada.
    const nros = [...new Set(pendientes.map(r => r.nro_muestra).filter(Boolean))];
    const ings = [];
    for (let i = 0; i < nros.length; i += 100) {
      const {data} = await sb.from('ingresos').select('od_id,nro_muestra,estudio_nombre').in('nro_muestra', nros.slice(i, i + 100));
      ings.push(...(data || []));
    }
    const validadas = new Set();
    const odIds = ings.map(i => i.od_id);
    for (let i = 0; i < odIds.length; i += 100) {
      const {data} = await sb.from('validaciones').select('od_id').in('od_id', odIds.slice(i, i + 100));
      (data || []).forEach(v => validadas.add(v.od_id));
    }
    const norm = t => String(t || '').replace(/\s+/g, ' ').trim().toUpperCase();
    const estaValidada = r => {
      if (r.od_id && ings.some(i => i.od_id === r.od_id)) return validadas.has(r.od_id);
      const delTubo = ings.filter(i => i.nro_muestra === r.nro_muestra);
      const misma = r.estudio_nombre ? delTubo.filter(i => norm(i.estudio_nombre) === norm(r.estudio_nombre)) : delTubo;
      return misma.length > 0 && misma.every(i => validadas.has(i.od_id));
    };
    const aValidar = pendientes.filter(estaValidada);
    for (let i = 0; i < aValidar.length; i += 100) {
      const ids = aValidar.slice(i, i + 100).map(r => r.id);
      await sb.from('seguimiento_manuales').update({ estado: 'validado' }).in('id', ids);
    }
    aValidar.forEach(r => { r.estado = 'validado'; });
  }

  await cargarSegExtra(segRows[area].filter(r => SEG_ACTIVOS.includes(r.estado)).map(r => r.nro_muestra));
  await cruzarNuevasMuestrasSeg(area);
  segRows[area] = segRows[area].filter(r => SEG_ACTIVOS.includes(r.estado));
  const nrosSeg = segRows[area].map(r => r.nro_muestra);
  if (area === 'manuales') {
    await cargarEnMatriculaGlobal(nrosSeg);
    await cargarEnRemisionGlobal(nrosSeg);
  } else {
    await cargarEnCorridaTBGlobal(nrosSeg);
  }

  // Auto-completar observación con "En proceso" si ya está en matrícula/corrida y no tiene observación.
  // El caso de "ya tiene algo escrito" se resuelve en el momento del escaneo
  // (ver marcarSeguimientoEnProceso), no aquí, para no borrar en cada recarga una
  // nota que se haya escrito DESPUÉS de que la muestra entró a proceso.
  // Si está en una remisión, la observación es "Remitida a Colcan" (gana sobre "En proceso")
  const setGrupo = area === 'manuales' ? enMatriculaGlobal : enCorridaTBGlobal;
  for (const r of segRows[area]) {
    let nueva = null;
    if (area === 'manuales' && enRemisionGlobal.has(r.nro_muestra) && (!r.observacion || r.observacion === 'En proceso')) nueva = OBS_REMITIDA;
    else if (!r.observacion && setGrupo.has(r.nro_muestra)) nueva = 'En proceso';
    if (nueva) {
      await sb.from('seguimiento_manuales').update({ observacion: nueva }).eq('id', r.id);
      r.observacion = nueva;
    }
  }

  renderSegTabla(area);
}

// Al escanear una muestra en una matrícula ('manuales') o en una corrida de TB ('tb'),
// su seguimiento en "Revisión de pendientes" pasa a "En proceso". SOBREESCRIBE lo que
// hubiera escrito antes: si la muestra ya entró a proceso, la nota de gestión anterior
// ("pendiente de llamar", "sin muestra", etc.) ya no aplica.
// No toca los seguimientos ya validados ni los que ya dicen "En proceso".
async function marcarSeguimientoEnProceso(nroMuestra, area) {
  return marcarSeguimientoConNota(nroMuestra, area, 'En proceso', [OBS_REMITIDA]);
}

// Al agregar una muestra a una remisión, su seguimiento de manuales pasa a "Remitida a Colcan"
async function marcarSeguimientoRemitida(nroMuestra) {
  return marcarSeguimientoConNota(nroMuestra, 'manuales', OBS_REMITIDA);
}

// Pone la nota en los seguimientos no validados de ese tubo. `respetar`: notas que no se pisan.
async function marcarSeguimientoConNota(nroMuestra, area, nota, respetar = []) {
  if (!nroMuestra) return 0;
  const {data, error} = await sb.from('seguimiento_manuales')
    .select('id,estado,observacion').eq('nro_muestra', nroMuestra).eq('area', area);
  if (error) { console.error('Error buscando seguimiento:', error); return 0; }
  const objetivo = (data || []).filter(r => r.estado !== 'validado' && r.observacion !== nota && !respetar.includes(r.observacion));
  if (!objetivo.length) return 0;
  const ids = objetivo.map(r => r.id);
  const {error: errUpd} = await sb.from('seguimiento_manuales')
    .update({ observacion: nota }).in('id', ids);
  if (errUpd) { console.error('Error marcando seguimiento:', errUpd); return 0; }
  // Reflejarlo en memoria por si la sección de revisión ya está cargada
  const lista = segRows[area] || [];
  for (const r of lista) if (ids.includes(r.id)) r.observacion = nota;
  return ids.length;
}

function renderSegTabla(area) {
  const hoy = new Date();
  const hoyISO = hoy.toISOString().slice(0,10);

  // Todos = sin gestionar + gestionados
  const f = segFiltro[area];
  let rows = f === 'sin' ? segRows[area].filter(r => r.estado === 'pendiente')
           : f === 'ges' ? segRows[area].filter(r => r.estado === 'gestionado')
           : segRows[area].filter(r => SEG_ACTIVOS.includes(r.estado));
  if (f === 'vence') rows = segRows[area].filter(r => SEG_ACTIVOS.includes(r.estado) && (opSeg(r)?.quedan ?? 99) <= 1);

  const q = (document.getElementById(`seg-buscar-${area}`)?.value || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(r => {
      const muestra = muestraSeg(r.nro_muestra);
      return r.nro_muestra?.toLowerCase().includes(q) ||
             (muestra?.paciente || '').toLowerCase().includes(q) ||
             (r.estudio_nombre || '').toLowerCase().includes(q) ||
             (r.observacion || '').toLowerCase().includes(q);
    });
  }

  // Orden por prioridad de gestión (lo que más necesita atención, arriba):
  //  1) estado: pendiente arriba, gestionado al fondo (validado al final)
  //  2) no recibidas arriba, recibidas abajo
  //  3) sin observación arriba, con observación abajo
  //  4) menor tiempo (días) arriba, mayor abajo; sin fecha va arriba
  // Usa la MISMA cuenta de días que se muestra en la columna (mismo fechaRef/hoyISO).
  const estadoRank = e => e === 'pendiente' ? 0 : e === 'gestionado' ? 1 : e === 'validado' ? 2 : 3;
  const deco = rows.map(r => {
    const muestra = muestraSeg(r.nro_muestra);
    const fechaRef = muestra?.fecha_recepcion || muestra?.fecha_ingreso;
    const dias = fechaRef ? diasHabilesGlobal(new Date(fechaRef).toISOString().slice(0,10), hoyISO) : null;
    return {
      r,
      est: estadoRank(r.estado),
      rec: muestra?.fecha_recepcion ? 1 : 0,                  // no recibida (0) arriba
      obs: (r.observacion && r.observacion.trim()) ? 1 : 0,   // sin observación (0) arriba
      dias: dias === null ? -Infinity : dias                  // sin fecha arriba; menor arriba
    };
  });
  deco.sort((a,b) => a.est - b.est || a.rec - b.rec || a.obs - b.obs || a.dias - b.dias);
  rows = deco.map(d => d.r);

  const countEl = document.getElementById(`seg-count-label-${area}`);
  const ultimaBusqueda = segRows[area].length ? segRows[area].reduce((a,b) => new Date(b.busqueda_hasta||0) > new Date(a.busqueda_hasta||0) ? b : a, segRows[area][0]) : null;
  if (countEl) {
    countEl.innerHTML = rows.length + ' registros' +
      (ultimaBusqueda?.busqueda_hasta
        ? ` <span style="color:var(--accent)">· Última búsqueda en LabCore hasta: ${fmt(ultimaBusqueda.busqueda_hasta)} ${fmtHora(ultimaBusqueda.busqueda_hasta)}</span>`
        : '');
  }

  const tbody = document.getElementById(`seg-tabla-${area}`);
  if (!tbody) return;

  if (!rows.length) {
    const vacio = { activos: 'Sin pendientes activos 🎉', sin: 'Nada sin gestionar 🎉', ges: 'No hay gestionados', vence: 'Nada vencido ni por vencer 🎉' };
    tbody.innerHTML = `<tr><td colspan="11" class="empty-state">${vacio[segFiltro[area]] || 'Sin registros de revisión'}</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map(r => {
    const muestra = muestraSeg(r.nro_muestra);
    const notaAux = muestra?.gestion || '—';
    const fechaRef = muestra?.fecha_recepcion || muestra?.fecha_ingreso;
    const prueba = muestra ? nombreCorto(muestra.estudio_nombre, muestra.estudio_codigo) : (r.estudio_nombre || '—');
    const cfg = CONFIG_PRUEBA[prueba];
    const limite = cfg?.limite || 3;
    const dias = fechaRef ? diasHabilesGlobal(new Date(fechaRef).toISOString().slice(0,10), hoyISO) : null;
    const enRecepcion = !!(muestra?.fecha_recepcion);
    const grupoInfo = area === 'manuales'
      ? enMatriculaGlobal.get(r.nro_muestra)
      : enCorridaTBGlobal.get(r.nro_muestra);
    const enGrupo = !!grupoInfo;
    const remInfo = area === 'manuales' ? enRemisionGlobal.get(r.nro_muestra) : null;
    const etiquetaRem = remInfo ? 'En remisión' + (remInfo.nombre ? ' ' + remInfo.nombre : '') + (remInfo.veces > 1 ? ` · ${remInfo.veces}ª vez` : '') : '';
    // Se muestra el nombre de la matrícula/corrida y, si estuvo en más de una, cuántas veces
    const etiquetaGrupo = (area === 'manuales' ? 'En matrícula' : 'En corrida TB')
      + (grupoInfo?.nombre ? ' ' + grupoInfo.nombre : '')
      + (grupoInfo?.veces > 1 ? ` · ${grupoInfo.veces}ª vez` : '');

    const rowBg = r.tipo === 'fantasma' ? 'background:var(--red-bg)'
      : r.estado === 'gestionado' ? 'background:var(--yellow-bg)'
      : remInfo ? 'background:var(--purple-bg)'
      : enGrupo ? 'background:var(--green-bg)' : '';

    const estiloRecepcion = enRecepcion
      ? 'border-bottom:2px solid var(--green);color:var(--green);font-weight:500'
      : 'color:var(--text3)';

    return `<tr style="${rowBg}">
      <td class="mono">${r.nro_muestra}</td>
      <td style="font-size:11px">${muestra?.paciente || '—'}${enGrupo ? ` <span style="font-size:9px;color:var(--green);border:0.5px solid var(--green-border);padding:1px 5px;border-radius:8px;background:var(--green-bg)">${etiquetaGrupo}</span>` : ''}${remInfo ? ` <span style="font-size:9px;color:var(--purple);border:0.5px solid #B6B1F0;padding:1px 5px;border-radius:8px;background:var(--purple-bg)"><i class="ti ti-send"></i> ${etiquetaRem}</span>` : ''}</td>
      <td style="font-size:11px">${prueba}</td>
      <td style="font-size:11px;color:var(--text2)">${muestra?.sede || '—'}</td>
      <td>${celdaOpSeg(opSeg(r))}</td>
      <td style="text-align:center">
        <span style="${estiloRecepcion};font-size:11px;padding-bottom:2px">${enRecepcion ? 'Recibida' : 'No recibida'}</span>
      </td>
      <td style="font-size:11px;color:var(--text2);max-width:120px;overflow:hidden;text-overflow:ellipsis" title="${notaAux}">${notaAux}</td>
      <td onclick="event.stopPropagation()">
        <input style="width:140px;font-size:11px;padding:2px 6px"
          value="${(r.observacion||'').replace(/"/g,'&quot;')}"
          placeholder="Observación..."
          onblur="actualizarObsSeguimiento('${r.id}','${area}',this.value)" />
      </td>
      <td style="font-size:11px;color:var(--text3)">${r.gestionado_por||'—'}</td>
      <td>
        <select style="font-size:10px;padding:2px 4px;border-radius:4px;border:0.5px solid var(--border2);background:var(--bg2)"
          onchange="cambiarEstadoSeguimiento('${r.id}','${area}',this.value)">
          <option value="pendiente" ${r.estado==='pendiente'?'selected':''}>Pendiente</option>
          <option value="gestionado" ${r.estado==='gestionado'?'selected':''}>Gestionado</option>
          <option value="nueva-muestra">Nueva muestra</option>
          <option value="anulado">Anulado</option>
          <option value="validado" ${r.estado==='validado'?'selected':''}>Validado</option>
        </select>
      </td>
      <td onclick="event.stopPropagation()">
        <button class="btn" style="padding:2px 7px;font-size:10px;color:var(--red);border-color:var(--red-border)"
          onclick="eliminarSeguimiento('${r.id}','${area}')">
          <i class="ti ti-trash"></i>
        </button>
      </td>
    </tr>`;
  }).join('');
}

async function actualizarObsSeguimiento(id, area, obs) {
  await sb.from('seguimiento_manuales').update({ observacion: obs, gestionado_por: currentUser }).eq('id', id);
  const row = segRows[area].find(r => r.id === id);
  if (row) { row.observacion = obs; row.gestionado_por = currentUser; }
}

async function cambiarEstadoSeguimiento(id, area, estado) {
  await sb.from('seguimiento_manuales').update({ estado, gestionado_por: currentUser, fecha: new Date().toISOString() }).eq('id', id);
  const row = segRows[area].find(r => r.id === id);
  if (row) { row.estado = estado; row.gestionado_por = currentUser; }
  if (!SEG_ACTIVOS.includes(estado)) segRows[area] = segRows[area].filter(r => r.id !== id);
  renderSegTabla(area);
  toast(estado === 'nueva-muestra' ? 'Marcada como nueva muestra: sale de la lista' : estado === 'anulado' ? 'Marcada como anulada: sale de la lista' : estado === 'validado' ? 'Marcada como validada: sale de la lista' : `Estado actualizado a ${estado}`, 'ok');
}

async function eliminarSeguimiento(id, area) {
  if (!confirm('¿Eliminar este registro de seguimiento?')) return;
  await sb.from('seguimiento_manuales').delete().eq('id', id);
  segRows[area] = segRows[area].filter(r => r.id !== id);
  renderSegTabla(area);
  toast('Registro eliminado', 'ok');
}

async function procesarSeguimientoPendientes(event, area) {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';

  const fechaBusqueda = document.getElementById(`seg-fecha-busqueda-${area}`).value;
  if (!fechaBusqueda) {
    toast('Indica hasta qué fecha y hora buscaste en LabCore antes de subir el Excel', 'err');
    document.getElementById(`seg-fecha-busqueda-${area}`).focus();
    return;
  }
  const busquedaUTC = localCOtoUTC(fechaBusqueda);
  toast('Procesando Excel...', 'info');

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!rows.length) { toast('El archivo está vacío', 'err'); return; }

      function norm(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim(); }
      function getV(row, keys) {
        for (const k of Object.keys(row)) {
          if (keys.includes(norm(k))) return String(row[k]).trim();
        }
        return '';
      }

      const vistos = new Set();
      const muestrasUnicas = rows.map(row => ({
        od_id:    getV(row, ['OD_ID','ODID','OD ID','ID ORDEN']),
        nro:      getV(row, ['NRO_MUESTRA','NRO MUESTRA','NUMERO MUESTRA','CODIGO','CÓDIGO','NRO','MUESTRA']),
        estudio:  getV(row, ['ESTUDIO_NOMBRE','ESTUDIO NOMBRE','ESTUDIO','PRUEBA','EXAMEN']),
        paciente: getV(row, ['PACIENTE','APELLIDOS','NOMBRES']),
        cedula:   getV(row, ['IDENTIFICACION','CEDULA','DOCUMENTO']),
        sede:     getV(row, ['SEDE','INSTITUCION','INSTITUCIÓN']),
      })).filter(m => {
        const key = m.nro || m.od_id;
        if (!key || vistos.has(key)) return false;
        vistos.add(key); return true;
      });

      const nros = muestrasUnicas.map(m => m.nro).filter(Boolean);
      const {data: existentes} = await sb.from('seguimiento_manuales')
        .select('nro_muestra,estado').eq('area', area).in('nro_muestra', nros);
      const existentesMap = {};
      (existentes||[]).forEach(e => { existentesMap[e.nro_muestra] = e.estado; });

      const hoyISO = hoyCO();
      let nuevos = 0, yaExisten = 0, ignorados = 0;

      for (const m of muestrasUnicas) {
        const nro = m.nro;
        if (['gestionado', 'validado', 'nueva-muestra', 'anulado'].includes(existentesMap[nro])) { ignorados++; continue; }
        if (existentesMap[nro] === 'pendiente') { yaExisten++; continue; }

        const enGestor = allMuestras.find(x => x.nro_muestra === nro || x.od_id === m.od_id);
        let tipo = 'pendiente';
        if (!enGestor) {
          const {data: val} = await sb.from('validaciones').select('od_id').eq('od_id', m.od_id||'').limit(1);
          tipo = (val && val.length) ? 'validado_sin_ingreso' : 'fantasma';
        } else if (['validado', 'nueva-muestra', 'anulado'].includes(enGestor.estado)) { ignorados++; continue; }

        await sb.from('seguimiento_manuales').insert({
          nro_muestra: nro,
          od_id: m.od_id || enGestor?.od_id || null,
          estudio_nombre: m.estudio || enGestor?.estudio_nombre || null,
          observacion: null,
          estado: 'pendiente',
          tipo,
          area,
          gestionado_por: currentUser,
          revision_fecha: hoyISO,
          busqueda_hasta: busquedaUTC
        });
        nuevos++;
      }

      await cargarSeguimiento(area);
      document.getElementById(`seg-fecha-busqueda-${area}`).value = '';
      toast(`✓ ${nuevos} nuevas · ${yaExisten} ya existían · ${ignorados} ignoradas (gestionadas/validadas)`, 'ok');

    } catch(err) {
      toast('Error: ' + err.message, 'err');
    }
  };
  reader.readAsArrayBuffer(file);
}

// ============================================================
// Revisión de pendientes: estados que se ven y oportunidad por prueba
// ============================================================
// En la lista solo quedan las pendientes y las gestionadas. Las validadas y las
// que pasaron a nueva muestra salen solas (igual que las validadas).
const SEG_ACTIVOS = ['pendiente', 'gestionado'];

// Si la prueba ya tiene una nueva muestra registrada (tabla nuevas_muestras) o en el
// gestor quedó en estado "nueva muestra", pasa a 'nueva-muestra' y sale de la lista.
async function cruzarNuevasMuestrasSeg(area) {
  const activos = segRows[area].filter(r => SEG_ACTIVOS.includes(r.estado));
  if (!activos.length) return;
  const nros = [...new Set(activos.map(r => r.nro_muestra).filter(Boolean))];
  const nms = [];
  for (let i = 0; i < nros.length; i += 100) {
    const {data} = await sb.from('nuevas_muestras').select('od_id,nro_muestra,estudio_nombre').in('nro_muestra', nros.slice(i, i + 100)).is('llego_en', null);
    nms.push(...(data || []));
  }
  const norm = t => String(t || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const tieneNM = r => {
    if (muestraSeg(r.nro_muestra)?.estado === 'nueva-muestra') return true;
    const delTubo = nms.filter(n => n.nro_muestra === r.nro_muestra);
    if (!delTubo.length) return false;
    if (r.od_id && delTubo.some(n => n.od_id)) return delTubo.some(n => n.od_id === r.od_id);
    return delTubo.some(n => !n.estudio_nombre || !r.estudio_nombre || norm(n.estudio_nombre) === norm(r.estudio_nombre));
  };
  const aNM = activos.filter(tieneNM);
  for (let i = 0; i < aNM.length; i += 100) {
    await sb.from('seguimiento_manuales').update({ estado: 'nueva-muestra' }).in('id', aNM.slice(i, i + 100).map(r => r.id));
  }
  aNM.forEach(r => { r.estado = 'nueva-muestra'; });
  // Las que en el gestor ya quedaron anuladas también salen solas
  // (por OD_ID si lo tiene: un tubo puede tener otra prueba que sigue activa)
  const pruebaDe = r => r.od_id ? (allMuestras.find(x => x.od_id === r.od_id) || [...segExtra.values()].find(x => x.od_id === r.od_id)) : muestraSeg(r.nro_muestra);
  const aAnu = activos.filter(r => r.estado !== 'nueva-muestra' && pruebaDe(r)?.estado === 'anulado');
  for (let i = 0; i < aAnu.length; i += 100) {
    await sb.from('seguimiento_manuales').update({ estado: 'anulado' }).in('id', aAnu.slice(i, i + 100).map(r => r.id));
  }
  aAnu.forEach(r => { r.estado = 'anulado'; });
}

// Oportunidad (días hábiles) de cada prueba según CONFIG_PRUEBA, contada desde la
// recepción (o el ingreso si aún no llega), con la fecha en que vence.
const sigDiaSeg = iso => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };
const venceCacheSeg = new Map();
function venceHabil(desdeISO, n) {
  const k = desdeISO + '|' + n;
  if (venceCacheSeg.has(k)) return venceCacheSeg.get(k);
  let d = desdeISO, c = 0;
  while (c < n) { const sig = sigDiaSeg(d); if (diasHabilesGlobal(d, sig) === 1) c++; d = sig; }
  venceCacheSeg.set(k, d); return d;
}
// Primer día de montaje de la prueba desde una fecha (igual que el Dashboard): la
// oportunidad se cuenta desde ese montaje. El sábado puede ser día de montaje (VPH),
// el domingo y los festivos no.
function proximoMontajeGlobal(desdeISO, montajeDow) {
  if (!montajeDow || !montajeDow.length) return desdeISO;
  for (let i = 0; i <= 14; i++) {
    const d = new Date(desdeISO + 'T12:00:00'); d.setDate(d.getDate() + i);
    const iso = d.toISOString().slice(0, 10), dow = d.getDay();
    const ayer = new Date(d); ayer.setDate(d.getDate() - 1);
    const habil = dow === 6 || diasHabilesGlobal(ayer.toISOString().slice(0, 10), iso) === 1;   // festivo entre semana = no
    if (montajeDow.includes(dow) && dow !== 0 && habil) return iso;
  }
  return desdeISO;
}
// Oportunidad de una muestra: días hábiles desde el primer montaje después de la
// RECEPCIÓN contra el límite de la prueba. Si el tubo no ha llegado no hay
// vencimiento (el laboratorio no puede hacer nada): se devuelve { sinRecibir, diasSinRecibir }
// y quedan queda indefinido, así no entra en "vence hoy / mañana" ni en lo urgente.
// Las ya validadas sin recepción registrada siguen usando el ingreso (cumplimiento).
function oportunidadMuestra(m) {
  if (!m) return null;
  if (!m.fecha_recepcion && !m.fecha_validacion) {
    if (!m.fecha_ingreso) return null;
    const ing = new Date(m.fecha_ingreso).toLocaleDateString('en-CA', { timeZone: TZ_CO });
    return { sinRecibir: true, diasSinRecibir: diasHabilesGlobal(ing, hoyCO()), ingreso: ing };
  }
  return calcOportunidad(m, m.fecha_recepcion || m.fecha_ingreso);
}
// Oportunidad contada desde el INGRESO, aunque no se haya recibido: solo para la
// alerta de "por recibir fuera de oportunidad" (muestras que no llegan a tiempo).
function oportunidadDesdeIngreso(m) {
  return m?.fecha_ingreso ? calcOportunidad(m, m.fecha_ingreso) : null;
}
function calcOportunidad(m, ref) {
  const cfg = CONFIG_PRUEBA[nombreCorto(m.estudio_nombre, m.estudio_codigo)] || {};
  const limite = cfg.limite || 3;
  const desde = new Date(ref).toLocaleDateString('en-CA', { timeZone: TZ_CO });
  const montaje = proximoMontajeGlobal(desde, cfg.montajeDow);
  const hoy = hoyCO();
  const usados = montaje >= hoy ? 0 : diasHabilesGlobal(montaje, hoy);
  return { usados, limite, quedan: limite - usados, vence: venceHabil(montaje, limite), montaje, porMontar: montaje > hoy, recibida: !!m.fecha_recepcion };
}
function opSeg(r) {
  const m = muestraSeg(r.nro_muestra);
  return m ? oportunidadMuestra(m) : null;
}
function celdaOpSeg(op) {
  if (!op) return '<span style="color:var(--text3)">—</span>';
  if (op.sinRecibir) {
    const ingTxt = new Date(op.ingreso + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
    const hace = op.diasSinRecibir === 0 ? 'ingresó hoy' : `ingresó hace ${op.diasSinRecibir} d háb.`;
    return `<div class="gv-op" title="El tubo aún no se recibe: la oportunidad empieza a contar cuando se escanee en recepción">
    <span class="gv-op-txt" style="color:var(--text3)">Sin recibir</span>
    <span class="gv-sub">${hace} · ${ingTxt}</span>
  </div>`;
  }
  const col = op.quedan < 0 ? 'var(--red)' : op.quedan <= 1 ? 'var(--yellow)' : 'var(--green)';
  const txt = op.quedan < 0 ? `Vencida hace ${-op.quedan} d` : op.quedan === 0 ? 'Vence hoy' : op.quedan === 1 ? 'Vence mañana' : `Quedan ${op.quedan} d`;
  const pct = Math.min(100, Math.max(4, op.usados / op.limite * 100));
  const venceTxt = new Date(op.vence + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
  const montajeTxt = new Date(op.montaje + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
  return `<div class="gv-op" title="${op.usados} de ${op.limite} días hábiles desde el montaje del ${montajeTxt} (primer montaje después de la recepción) · vence ${venceTxt}">
    <span class="gv-op-txt" style="color:${col}">${txt}</span>
    <div class="gv-op-bar"><i style="width:${pct}%;background:${col}"></i></div>
    <span class="gv-sub">${op.porMontar ? 'Se monta ' + montajeTxt : op.usados + '/' + op.limite + ' d háb.'} · vence ${venceTxt}</span>
  </div>`;
}

function diasHabilesGlobal(fechaInicio, fechaFin) {
  const FESTIVOS = { has: esFestivoCO };   // festivos de Colombia de cualquier año (js/festivos.js)
  const start = new Date(fechaInicio + 'T12:00:00');
  const end = new Date(fechaFin + 'T12:00:00');
  if (end <= start) return 0;
  let count = 0;
  const cur = new Date(start);
  cur.setDate(cur.getDate() + 1);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0,10);
    const dow = cur.getDay();
    if (dow !== 0 && dow !== 6 && !FESTIVOS.has(iso)) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

// ============================================================
// INICIO
// ============================================================
