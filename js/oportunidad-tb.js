// ============================================================
// TUBERCULOSIS — OPORTUNIDAD SEGÚN EL PORTAFOLIO
// ============================================================
// Portafolio: días de proceso lunes, miércoles y viernes; tiempo de informe 1 día
// hábil a partir del día de proceso. El sábado, el domingo y los festivos no son
// días hábiles. Es la misma regla de oportunidad del resto de pruebas
// (oportunidadMuestra, con CONFIG_PRUEBA.TB = {montajeDow:[1,3,5], limite:1}):
//   día de proceso = primer L/Mi/V desde la recepción (ese mismo día si es L/Mi/V)
//   vence          = 1 día hábil después del día de proceso
// Todo sale de allMuestras (en memoria); solo el cumplimiento de los últimos
// 30 días hace una consulta pequeña (dos columnas) cada 10 minutos.
// ============================================================
const TB_COD = '1001662';
let tbOpFiltro = 'todas';
let tbOpCumpl = null;
let tbOpCumplCargado = 0;

const esTB = m => m.estudio_codigo === TB_COD || nombreCorto(m.estudio_nombre, m.estudio_codigo) === 'TB';
const tbHoras = iso => (Date.now() - Date.parse(iso)) / 3600e3;
const fechaCortaTB = iso => new Date(iso + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });

// Muestras de TB recibidas que siguen esperando resultado, con su oportunidad
function tbEnEspera() {
  return (allMuestras || [])
    .filter(m => esTB(m) && (m.estado === 'sin-validar' || m.estado === 'reproceso') && m.fecha_recepcion)
    .map(m => ({ ...m, horas: tbHoras(m.fecha_recepcion), op: oportunidadMuestra(m) }))
    .sort((a, b) => (a.op?.quedan ?? 9) - (b.op?.quedan ?? 9) || b.horas - a.horas);
}

// crit = vencida · warn = vence hoy · ok = todavía tiene tiempo
const tbSemaforo = op => !op ? 'ok' : op.quedan < 0 ? 'crit' : op.quedan === 0 ? 'warn' : 'ok';

function resumenOportunidadTB() {
  const espera = tbEnEspera();
  return {
    espera,
    vencidas: espera.filter(m => tbSemaforo(m.op) === 'crit').length,
    porVencer: espera.filter(m => tbSemaforo(m.op) === 'warn').length,   // vencen hoy
  };
}

function actualizarBadgeTB() {
  const b = document.getElementById('badge-tb-op');
  if (!b) return;
  const { vencidas, porVencer } = resumenOportunidadTB();
  const n = vencidas + porVencer;
  b.textContent = n;
  b.style.display = n ? 'inline' : 'none';
  b.style.background = vencidas ? 'var(--red-bg)' : 'var(--yellow-bg)';
  b.style.color = vencidas ? 'var(--red)' : 'var(--yellow)';
  b.title = `${vencidas} vencida(s) · ${porVencer} vencen hoy`;
}

// Cumplimiento de los últimos 30 días: validadas a más tardar el día en que vencían
async function cargarCumplimientoTB(force = false) {
  if (!force && tbOpCumpl && Date.now() - tbOpCumplCargado < 600000) return;
  const desde = new Date(Date.now() - 30 * 86400e3).toISOString();
  const { data, error } = await sb.from('v_muestras')
    .select('estudio_codigo,estudio_nombre,fecha_recepcion,fecha_validacion')
    .eq('estudio_codigo', TB_COD).eq('estado', 'validado')
    .gte('fecha_validacion', desde);
  if (error) { console.error('Cumplimiento TB:', error); return; }
  const diaCO = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ_CO });
  const filas = (data || []).filter(r => r.fecha_recepcion && r.fecha_validacion);
  const aTiempo = filas.filter(r => { const op = oportunidadMuestra(r); return op && diaCO(r.fecha_validacion) <= op.vence; }).length;
  tbOpCumpl = { n: filas.length, aTiempo, pct: filas.length ? Math.round(100 * aTiempo / filas.length) : null };
  tbOpCumplCargado = Date.now();
}

function chipTBOp(el, val) {
  tbOpFiltro = val;
  document.querySelectorAll('#tb-op-chips .chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  renderOportunidadTB();
}

function textoOpTB(op) {
  if (!op) return '—';
  if (op.quedan < 0) return `Vencida hace ${-op.quedan} d háb.`;
  if (op.quedan === 0) return 'Vence hoy';
  return `Quedan ${op.quedan} d háb.`;
}

function renderOportunidadTB() {
  const cont = document.getElementById('tb-op-tabla');
  if (!cont) return;
  const { espera, vencidas, porVencer } = resumenOportunidadTB();
  const kpi = (lbl, val, color, sub) => `<div class="mc"><div class="mc-label">${lbl}</div><div class="mc-value" style="color:${color}">${val}</div>${sub ? `<div class="mc-sub">${sub}</div>` : ''}</div>`;
  const c = tbOpCumpl;
  const colorCumpl = !c || c.pct === null ? 'var(--text2)' : c.pct >= 90 ? 'var(--green)' : c.pct >= 85 ? 'var(--yellow)' : 'var(--red)';
  document.getElementById('tb-op-kpis').innerHTML =
    kpi('Esperando resultado', espera.length, 'var(--text)', 'recibidas, sin validar') +
    kpi('Vencen hoy', porVencer, porVencer ? 'var(--yellow)' : 'var(--text)', 'hay que validarlas hoy') +
    kpi('Vencidas', vencidas, vencidas ? 'var(--red)' : 'var(--text)', 'pasaron el día límite del portafolio') +
    kpi('Cumplimiento 30 días', c && c.pct !== null ? c.pct + ' %' : '—', colorCumpl, c ? `${c.aTiempo} de ${c.n} validadas a tiempo` : 'calculando…');

  let filas = espera;
  if (tbOpFiltro === 'alerta') filas = espera.filter(m => tbSemaforo(m.op) !== 'ok');
  document.getElementById('tb-op-resumen').textContent = espera.length ? `${filas.length} de ${espera.length}` : '';

  const col = { ok: 'var(--green)', warn: 'var(--yellow)', crit: 'var(--red)' };
  const bg = { ok: 'var(--green-bg)', warn: 'var(--yellow-bg)', crit: 'var(--red-bg)' };
  cont.innerHTML = filas.length ? filas.map(m => {
    const s = tbSemaforo(m.op);
    const enCorr = typeof enCorridaTBGlobal !== 'undefined' ? enCorridaTBGlobal.get(m.nro_muestra) : null;
    const pct = m.op ? Math.min(100, Math.max(6, (m.op.usados + 1) / (m.op.limite + 1) * 100)) : 0;
    return `<tr${s === 'crit' ? ' style="background:#FDF6F6"' : ''}>
      <td class="mono" style="font-size:11px">${m.nro_muestra}</td>
      <td style="font-size:11.5px">${m.paciente || '—'}</td>
      <td style="font-size:11px;color:var(--text2)">${m.sede || '—'}</td>
      <td style="font-size:11px">${fmt(m.fecha_recepcion)} ${fmtHora(m.fecha_recepcion)}</td>
      <td style="font-size:11px">${m.op ? fechaCortaTB(m.op.montaje) : '—'}</td>
      <td style="min-width:150px">
        <div class="gv-op">
          <span class="gv-op-txt" style="color:${col[s]}">${textoOpTB(m.op)}</span>
          <div class="gv-op-bar"><i style="width:${pct}%;background:${col[s]}"></i></div>
          <span class="gv-sub">vence ${m.op ? fechaCortaTB(m.op.vence) : '—'}</span>
        </div>
      </td>
      <td style="font-size:11px">${enCorr ? `<span class="mono">${enCorr.nombre || 'Sí'}</span>` : '<span style="color:var(--text3)">Sin montar</span>'}</td>
      <td>${pill(m.estado)}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="8" class="empty-state">${tbOpFiltro === 'alerta' ? 'Nada vence hoy ni está vencido 🎉' : 'No hay muestras de TB esperando resultado'}</td></tr>`;
  actualizarBadgeTB();
}

async function initOportunidadTB() {
  renderOportunidadTB();
  const nros = tbEnEspera().map(m => m.nro_muestra);
  await Promise.all([
    nros.length && typeof cargarEnCorridaTBGlobal === 'function' ? cargarEnCorridaTBGlobal(nros) : null,
    cargarCumplimientoTB(),
  ]);
  renderOportunidadTB();
}

// Cada minuto se repinta (cambia el día a medianoche); sin consultas
setInterval(() => {
  if (!currentUser) return;
  actualizarBadgeTB();
  if (document.getElementById('page-tuberculosis')?.classList.contains('active')) renderOportunidadTB();
}, 60000);
