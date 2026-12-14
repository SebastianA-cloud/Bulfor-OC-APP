// ═══════════════════════════════════════════════════════════════════════════
// RECURSOS HUMANOS — LICENCIAS Y AUSENCIAS
//
// Pedido de Seba (30-11-2026), reglas del POS-AD-28:
//  · Si hay alguien con licencia médica u otra ausencia, no se aprueban
//    vacaciones en esas fechas. Las ausencias se anotan aquí, salen en el
//    calendario y en los avisos al aprobar, y el portal no deja pedir esas
//    fechas (la regla vive en la base: portal_solicitar).
//  · Los permisos por horas y la recuperación de horas se quitaron de la app
//    (decisión de Seba, 14-12-2026): ya no se recuperan, solo se descuentan de
//    la remuneración y se conversan directo con Jefatura. Las tablas
//    permisos_horas y permisos_recuperaciones siguen en la base, sin uso.
//
// Usa los arreglos y ayudas del módulo de vacaciones de index.html
// (personal, vacSolicitudes, rpcVac, rangoLegible, nombreDe, campoRRHH...).
// ═══════════════════════════════════════════════════════════════════════════

const TIPOS_AUSENCIA = { licencia: 'Licencia médica', permiso: 'Permiso', otra: 'Otra ausencia' };

// cerrarTodosLosModales() quita las ventanas cuyo id está en MODAL_OVERLAY_IDS.
// Este archivo carga antes que esa lista, así que cada ventana se anota al abrirse.
function lpRegistrarModal(id) {
  if (typeof MODAL_OVERLAY_IDS !== 'undefined' && !MODAL_OVERLAY_IDS.includes(id)) MODAL_OVERLAY_IDS.push(id);
}

// Se llama desde cargarRRHH y recargarVacaciones. Si las tablas todavía no
// existen (antes de aplicar la migración), deja todo vacío sin romper nada.
async function cargarAusenciasYHoras() {
  try { vacAusencias = await fetchAllSilencioso('personal_ausencias', 'select=*&order=fecha_inicio.desc'); }
  catch (e) { vacAusencias = []; }
  // Confirmaciones firmadas (confirmaciones-vacaciones.js).
  if (typeof cargarConfirmacionesVac === 'function') await cargarConfirmacionesVac();
}
// Igual que fetchAll pero sin mostrar error si la tabla aún no existe.
async function fetchAllSilencioso(tabla, query) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await sb(`${tabla}?${query}`, { headers: { 'Range': `${off}-${off + 999}` } });
    if (!r.ok) return out;
    const filas = await r.json();
    if (!Array.isArray(filas) || !filas.length) return out;
    out.push(...filas);
    if (filas.length < 1000) return out;
  }
}

// Ausencias de OTRAS personas que se cruzan con esas fechas.
function ausenciasQueCruzan(personalId, desde, hasta) {
  if (!desde || !hasta) return [];
  return vacAusencias.filter(a => a.personal_id !== personalId && a.fecha_inicio <= hasta && a.fecha_fin >= desde);
}
// Aviso para el formulario y el detalle de una solicitud.
function avisoAusenciasHTML(personalId, desde, hasta) {
  const lista = ausenciasQueCruzan(personalId, desde, hasta);
  if (!lista.length) return '';
  return `<div style="background:var(--red-light);border:1px solid var(--red);border-radius:var(--radius);padding:11px 14px;margin:10px 0 16px;font-size:12.5px;color:var(--red)">
    <strong>Hay personal ausente en estas fechas</strong>
    ${lista.map(a => `<div style="margin-top:4px">${escapeHtml(nombreDe(a.personal_id))}: ${escapeHtml(TIPOS_AUSENCIA[a.tipo] || 'Ausencia')} · ${rangoLegible(a.fecha_inicio, a.fecha_fin)}</div>`).join('')}
    <div style="margin-top:8px;opacity:.85">Según el POS-AD-28, mientras alguien está con licencia o ausente no se aprueban vacaciones.</div>
  </div>`;
}

// ─── Licencias y ausencias de UN trabajador (pestaña de su ficha) ───────────
// Antes había una pestaña general con todo el personal; desde el 03-12-2026
// (pedido de Seba) cada persona tiene esto dentro de su ficha de vacaciones.
function htmlLicenciasTrabajador(pid) {
  const hoy = vacHoy();
  const aus = vacAusencias.filter(a => a.personal_id === pid);
  const vigentes = aus.filter(a => a.fecha_fin >= hoy).sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio));
  const pasadas = aus.filter(a => a.fecha_fin < hoy).sort((a, b) => b.fecha_inicio.localeCompare(a.fecha_inicio));
  const filaAus = a => `
    <div class="vac-alerta" onclick="abrirFormAusencia(${a.id}, ${pid})">
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:500">${escapeHtml(TIPOS_AUSENCIA[a.tipo] || 'Ausencia')}</div>
        <div style="font-size:11.5px;color:var(--text-2);margin-top:2px">${rangoLegible(a.fecha_inicio, a.fecha_fin)}${a.observacion ? ' · ' + escapeHtml(a.observacion) : ''}</div>
      </div>
      ${a.fecha_inicio <= hoy && a.fecha_fin >= hoy ? '<span class="badge-estado err">Ausente hoy</span>' : ''}
      <i class="ti ti-chevron-right" style="color:var(--text-3)" aria-hidden="true"></i>
    </div>`;
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap">
      <div style="font-size:14px;font-weight:600">Licencias y ausencias</div>
      <button class="page-btn" onclick="abrirFormAusencia(null, ${pid})"><i class="ti ti-plus" aria-hidden="true"></i> Registrar</button>
    </div>
    <div class="table-card" style="padding:0;margin-bottom:22px">
      ${vigentes.length ? vigentes.map(filaAus).join('') : '<div style="padding:16px 18px;font-size:13px;color:var(--text-3)">Sin licencias ni ausencias vigentes o próximas.</div>'}
      ${pasadas.length ? `<details style="border-top:1px solid var(--border)"><summary style="padding:12px 18px;font-size:12.5px;color:var(--text-2);cursor:pointer">Anteriores (${pasadas.length})</summary>${pasadas.map(filaAus).join('')}</details>` : ''}
      <div style="padding:10px 18px;font-size:11.5px;color:var(--text-3);border-top:1px solid var(--border)">Mientras alguien está ausente no se aprueban vacaciones de otros. En el portal sus compañeros solo ven "Ausente", sin el motivo.</div>
    </div>
    <div id="lp-error" style="display:none;font-size:12px;color:var(--red);margin-bottom:10px"></div>`;
}

function repintarLicencias() {
  renderVacaciones();
  if (typeof renderPersonal === 'function') renderPersonal();
  // Si el formulario se abrió desde la ficha del trabajador, se vuelve a ella.
  if (lpVolverA) { const pid = lpVolverA; lpVolverA = null; abrirLicenciasTrabajador(pid); }
}
// Trabajador cuya ficha abrió el formulario (null si vino del calendario).
let lpVolverA = null;

function opcionesTrabajadores(sel) {
  return personal.filter(p => p.estado === 'activo' || p.id === sel)
    .map(p => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${escapeHtml(p.nombre)}</option>`).join('');
}

function modalLP(id, titulo, cuerpo) {
  lpRegistrarModal(id);
  cerrarTodosLosModales();
  const modal = document.createElement('div');
  modal.id = id;
  modal.className = 'modal-overlay';
  modal.onclick = e => { if (e.target === modal) cerrarTodosLosModales(); };
  modal.innerHTML = `
    <div class="modal-shell" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div style="font-size:16px;font-weight:600">${titulo}</div>
        <button onclick="cerrarTodosLosModales()" class="modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="modal-body">${cuerpo}</div>
    </div>`;
  document.body.appendChild(modal);
}
function botonesLP(guardar, borrar) {
  return `<div id="lp-error" style="display:none;font-size:12px;color:var(--red);margin-bottom:10px"></div>
    <div style="display:flex;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid var(--border)">
      <div>${borrar ? `<button class="page-btn" style="padding:8px 14px;color:var(--red)" onclick="${borrar}">Borrar</button>` : ''}</div>
      <div style="display:flex;gap:8px">
        <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cancelar</button>
        <button class="page-btn" style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="${guardar}">Guardar</button>
      </div>
    </div>`;
}
function errorLP(msg) { const e = document.getElementById('lp-error'); if (e) { e.textContent = msg; e.style.display = 'block'; } }

// ─── Formulario de licencia / ausencia ─────────────────────────────────────
function abrirFormAusencia(id, pid) {
  lpVolverA = pid || null;
  const a = id ? vacAusencias.find(x => x.id === id) : null;
  modalLP('lp-ausencia-overlay', a ? 'Licencia o ausencia' : 'Registrar licencia o ausencia', `
    ${campoRRHH('lp-a-persona', 'Trabajador', `<select id="lp-a-persona" style="width:100%"><option value="">Elige…</option>${opcionesTrabajadores(a ? a.personal_id : (pid || null))}</select>`)}
    ${campoRRHH('lp-a-tipo', 'Tipo', `<select id="lp-a-tipo" style="width:100%">${Object.entries(TIPOS_AUSENCIA).map(([k, v]) => `<option value="${k}"${a && a.tipo === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campoRRHH('lp-a-desde', 'Desde', `<input type="date" id="lp-a-desde" value="${(a && a.fecha_inicio) || ''}">`)}
      ${campoRRHH('lp-a-hasta', 'Hasta (inclusive)', `<input type="date" id="lp-a-hasta" value="${(a && a.fecha_fin) || ''}">`)}
    </div>
    ${campoRRHH('lp-a-obs', 'Observación (solo la ve administración)', `<input type="text" id="lp-a-obs" maxlength="200" value="${escapeHtml((a && a.observacion) || '')}" placeholder="Ej. N° de licencia" style="padding-left:12px">
      <div style="font-size:11.5px;color:var(--text-2);margin-top:4px"><i class="ti ti-shield-lock" aria-hidden="true"></i> Anota solo el N° de licencia o un dato administrativo. <strong>Nunca el diagnóstico</strong>: es un dato de salud y no se necesita para esto.</div>`)}
    <div id="lp-a-choque"></div>
    ${botonesLP(`guardarAusencia(${a ? a.id : 'null'}, this)`, a ? `borrarAusencia(${a.id}, this)` : '')}`);
  // Aviso: vacaciones de otros que ya caen dentro de esta ausencia.
  const avisar = () => {
    const d = document.getElementById('lp-a-desde').value, h = document.getElementById('lp-a-hasta').value;
    const pid = Number(document.getElementById('lp-a-persona').value) || null;
    const box = document.getElementById('lp-a-choque');
    const cruces = d && h ? solapamientos(pid, d, h, null).filter(o => !o.mismo) : [];
    box.innerHTML = cruces.length ? `<div style="background:var(--amber-light);border:1px solid var(--amber);border-radius:var(--radius);padding:10px 14px;margin-bottom:12px;font-size:12.5px;color:var(--amber)">
      Ya hay vacaciones en esas fechas: ${cruces.map(o => `${escapeHtml(nombreDe(o.personal_id))} (${rangoLegible(o.fecha_inicio, o.fecha_fin)}${o.estado === 'pendiente' ? ', pendiente' : ''})`).join('; ')}. Revisa si corresponde mantenerlas.</div>` : '';
  };
  ['lp-a-desde', 'lp-a-hasta', 'lp-a-persona'].forEach(x => document.getElementById(x).addEventListener('change', avisar));
  avisar();
}

async function guardarAusencia(id, btn) {
  const pid = Number(document.getElementById('lp-a-persona').value);
  const desde = document.getElementById('lp-a-desde').value, hasta = document.getElementById('lp-a-hasta').value;
  if (!pid) return errorLP('Elige al trabajador.');
  if (!desde || !hasta) return errorLP('Faltan las fechas.');
  if (hasta < desde) return errorLP('La fecha de término no puede ser anterior a la de inicio.');
  const payload = { personal_id: pid, tipo: document.getElementById('lp-a-tipo').value, fecha_inicio: desde, fecha_fin: hasta,
    observacion: document.getElementById('lp-a-obs').value.trim() || null, updated_at: new Date().toISOString() };
  if (!id) payload.creado_por = usuarioActualVac();
  btn.disabled = true;
  try {
    const res = id
      ? await sb(`personal_ausencias?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(payload) })
      : await sb('personal_ausencias', { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) throw new Error((await res.text()) || 'No se pudo guardar.');
    await cargarAusenciasYHoras();
    cerrarTodosLosModales(); repintarLicencias();
    toast(id ? 'Ausencia actualizada' : 'Ausencia registrada');
  } catch (e) { errorLP(e.message); btn.disabled = false; }
}

async function borrarAusencia(id, btn) {
  if (!confirm('¿Borrar esta licencia o ausencia?')) return;
  btn.disabled = true;
  const res = await sb(`personal_ausencias?id=eq.${id}`, { method: 'DELETE' });
  if (!res.ok) { errorLP('No se pudo borrar.'); btn.disabled = false; return; }
  await cargarAusenciasYHoras();
  cerrarTodosLosModales(); repintarLicencias();
  toast('Ausencia borrada');
}

// Para la lista de alertas del Resumen de Vacaciones: quién está con licencia o ausente hoy.
function alertasAusencias() {
  const hoy = vacHoy();
  return vacAusencias.filter(a => a.fecha_inicio <= hoy && a.fecha_fin >= hoy).map(a => ({ tipo: 'err',
    texto: `<strong>${escapeHtml(nombreDe(a.personal_id))}</strong> está ausente hoy (${escapeHtml((TIPOS_AUSENCIA[a.tipo] || 'ausencia').toLowerCase())}, ${rangoLegible(a.fecha_inicio, a.fecha_fin)}): no se aprueban vacaciones en esas fechas.`,
    onclick: `abrirLicenciasTrabajador(${a.personal_id})` }));
}

// Abre la ficha del trabajador en su pestaña "Licencias" (desde las alertas
// del Resumen y después de guardar o borrar una ausencia).
function abrirLicenciasTrabajador(pid) {
  vacFichaTab = { id: pid, tab: 'licencias' };
  abrirPerfilVacaciones(pid);
}

// Trabajadores con historial: no se eliminan (se conservan 5 años).
function tieneHistorialRRHH(pid) {
  return vacSolicitudes.some(s => s.personal_id === pid) || vacPeriodos.some(p => p.personal_id === pid)
    || vacAusencias.some(x => x.personal_id === pid);
}

// Hojas extra del Excel de vacaciones.
function hojasLicenciasPermisos(libro) {
  const rut = id => (personal.find(p => p.id === id) || {}).rut || '';
  const hoja = (nombre, filas) => XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas.length ? filas : [{ '': 'Sin registros' }]), nombre);
  hoja('Licencias y ausencias', vacAusencias.map(a => ({ 'Trabajador': nombreDe(a.personal_id), 'RUT': rut(a.personal_id),
    'Tipo': TIPOS_AUSENCIA[a.tipo] || a.tipo, 'Desde': a.fecha_inicio, 'Hasta': a.fecha_fin, 'Observación': a.observacion || '', 'Registrado por': a.creado_por || '' })));
}

// Comprobante de feriado: la Confirmación de vacaciones RE-AD-28/26 llena con
// los datos de la app, para imprimir y firmar AL REGRESO (POS-AD-28, 6.4).
function imprimirComprobanteVacaciones(solId) {
  const s = vacSolicitudes.find(x => x.id === solId);
  if (!s) return;
  const p = personal.find(x => x.id === s.personal_id) || {};
  const tramos = tramosDe(solId);
  const saldo = saldoDeTrabajador(s.personal_id);
  const periodos = tramos.map(t => saldo.periodos.find(x => x.id === t.periodo_id)).filter(Boolean);
  const pendientes = redondear(periodos.reduce((n, x) => n + Math.max(0, x.disponibles), 0));
  const total = periodos.length && pendientes === 0;
  const f = iso => iso ? iso.split('-').reverse().join('-') : '';
  const e = x => escapeHtml(String(x ?? ''));
  // Mismo logo del encabezado de los POE. La ventana nueva no tiene dirección propia,
  // así que la imagen se pide con la dirección completa de la app.
  const logo = new URL('logo-poe.png', location.href).href;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Confirmación de vacaciones · ${e(p.nombre)}</title>
  <style>
    @page { size: A4; margin: 18mm 16mm; }
    body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; color: #000; margin: 0; }
    table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; }
    td, th { border: 1px solid #555; padding: 6px 8px; vertical-align: middle; text-align: left; }
    th, td.g { background: #eee; font-weight: bold; }
    .enc td { border: 1px solid #555; } .enc .tit { text-align: center; font-size: 15pt; font-weight: bold; }
    h2 { font-size: 12pt; margin: 14px 0 4px; }
    .firmas { display: flex; gap: 40px; margin-top: 70px; } .firmas div { flex: 1; border-top: 1px solid #000; text-align: center; padding-top: 4px; font-size: 10pt; }
    .nota { font-size: 9.5pt; color: #333; margin-top: 18px; }
    @media print { .no-print { display: none; } }
  </style></head><body>
  <div class="no-print" style="background:#fff7e6;border:1px solid #e0a800;padding:8px 12px;margin-bottom:12px;font-size:10pt">
    Imprime este comprobante y fírmenlo <strong>cuando el trabajador regrese</strong> de sus vacaciones. <button onclick="window.print()">Imprimir</button></div>
  <table class="enc"><tr>
    <td style="width:24%;text-align:center"><img src="${logo}" alt="Farmacia Bulfor · Recetario magistral" style="width:100%;max-width:170px;height:auto;display:block;margin:0 auto"></td>
    <td class="tit">Confirmación de vacaciones</td>
    <td style="width:30%;font-size:9.5pt">Código: RE-AD-28/26<br>Referencia: POS-AD-28/26<br>Emisión: DICIEMBRE 2026</td></tr></table>
  <div style="text-align:center;font-size:10pt"><strong>Sociedad Farmacéutica Bulfor Ltda.</strong> · RUT 76.186.755-5 · Coquimbo 35, Santiago · Tel. +56 2 2635 5809</div>
  <p><strong>Se firma al regreso de las vacaciones</strong>, confirmando que el trabajador efectivamente hizo uso de ellas.</p>
  <h2>1. Datos del trabajador</h2>
  <table><tr><td class="g" style="width:28%">Nombre</td><td>${e(p.nombre)}</td></tr>
    <tr><td class="g">RUT</td><td>${e(p.rut)}</td></tr><tr><td class="g">Cargo</td><td>${e(p.cargo)}</td></tr>
    <tr><td class="g">Fecha de ingreso</td><td>${f(p.fecha_ingreso)}</td></tr>
    <tr><td class="g">Período(s) de vacaciones</td><td>${tramos.map(t => `${e(t.periodo)} (${String(Number(t.dias)).replace('.', ',')} día${Number(t.dias) === 1 ? '' : 's'})`).join(' · ') || '—'}</td></tr></table>
  <h2>2. Vacaciones tomadas</h2>
  <table><tr><th>N°</th><th>Desde</th><th>Hasta</th><th>Días hábiles</th><th>Tipo</th></tr>
    <tr><td>1</td><td>${f(s.fecha_inicio)}</td><td>${f(s.fecha_fin)}</td><td>${String(Number(s.dias_habiles)).replace('.', ',')}</td><td>${Number(s.dias_habiles) >= 10 ? 'Continuo' : 'Días sueltos / tramo menor'}</td></tr></table>
  <table><tr><td class="g" style="width:45%">Uso del período</td><td>${total ? '☒ Total &nbsp;&nbsp; ☐ Parcial' : '☐ Total &nbsp;&nbsp; ☒ Parcial'}</td></tr>
    <tr><td class="g">Total de días hábiles confirmados</td><td>${String(Number(s.dias_habiles)).replace('.', ',')}</td></tr>
    <tr><td class="g">Días pendientes del período</td><td>${String(pendientes).replace('.', ',')}</td></tr>
    <tr><td class="g">N° de solicitud en la app</td><td>${s.id}</td></tr></table>
  <h2>3. Declaración</h2>
  <p>El trabajador individualizado confirma que hizo uso efectivo de su feriado legal en las fechas indicadas, con goce de remuneración íntegra, y que los días pendientes del período son los señalados en este documento.</p>
  <p style="margin-top:18px">Fecha de firma: ____ / ____ / ________</p>
  <div class="firmas"><div>Firma empleador / Representante legal</div><div>Firma del trabajador</div></div>
  <p class="nota">Si las fechas tomadas no coinciden con las de arriba (por ejemplo, volvió antes), corrige primero la solicitud en la app y vuelve a imprimir. Original a la carpeta del trabajador; copia al trabajador si la solicita.</p>
  </body></html>`;
  const w = window.open('', '_blank');
  if (!w) { toast('El navegador bloqueó la ventana. Permite ventanas emergentes para imprimir.', 'err'); return; }
  w.document.open(); w.document.write(html); w.document.close();
}
