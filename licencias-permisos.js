// ═══════════════════════════════════════════════════════════════════════════
// RECURSOS HUMANOS — LICENCIAS / AUSENCIAS Y PERMISOS POR HORAS
//
// Pedido de Seba (30-11-2026), reglas del POS-AD-28:
//  · Si hay alguien con licencia médica u otra ausencia, no se aprueban
//    vacaciones en esas fechas. Las ausencias se anotan aquí, salen en el
//    calendario y en los avisos al aprobar, y el portal no deja pedir esas
//    fechas (la regla vive en la base: portal_solicitar).
//  · Permisos por horas o medios días (permisos_horas): los pide el trabajador
//    desde el portal o los registra la oficina, indicando si las horas se
//    RECUPERARÁN otro día o se DESCONTARÁN de la remuneración. No se
//    descuentan de las vacaciones (decisión de Seba). Las horas a recuperar
//    forman un saldo: el trabajador informa qué día recupera y cuántas horas
//    (permisos_recuperaciones) y la oficina lo confirma.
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
  try {
    const [aus, per, rec] = await Promise.all([
      fetchAllSilencioso('personal_ausencias', 'select=*&order=fecha_inicio.desc'),
      fetchAllSilencioso('permisos_horas', 'select=*&order=fecha.desc,id.desc'),
      fetchAllSilencioso('permisos_recuperaciones', 'select=*&order=fecha.desc,id.desc'),
    ]);
    vacAusencias = aus; vacPermisos = per; vacRecuperaciones = rec;
  } catch (e) { vacAusencias = []; vacPermisos = []; vacRecuperaciones = []; }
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

// ─── Pestaña "Licencias y permisos" ────────────────────────────────────────
function renderVacLicencias(cont) {
  const hoy = vacHoy();
  const activos = personal.filter(p => p.estado === 'activo');
  const ausentesHoy = vacAusencias.filter(a => a.fecha_inicio <= hoy && a.fecha_fin >= hoy);
  const vigentesYFuturas = vacAusencias.filter(a => a.fecha_fin >= hoy).sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio));
  const pasadas = vacAusencias.filter(a => a.fecha_fin < hoy).slice(0, 15);

  const filaAus = a => `
    <div class="vac-alerta" onclick="abrirFormAusencia(${a.id})">
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:500">${escapeHtml(nombreDe(a.personal_id))}</div>
        <div style="font-size:11.5px;color:var(--text-2);margin-top:2px">${escapeHtml(TIPOS_AUSENCIA[a.tipo] || 'Ausencia')} · ${rangoLegible(a.fecha_inicio, a.fecha_fin)}${a.observacion ? ' · ' + escapeHtml(a.observacion) : ''}</div>
      </div>
      ${a.fecha_inicio <= hoy && a.fecha_fin >= hoy ? '<span class="badge-estado err">Ausente hoy</span>' : ''}
      <i class="ti ti-chevron-right" style="color:var(--text-3)" aria-hidden="true"></i>
    </div>`;

  const tarjetaAusencias = `
    <div class="table-card" style="padding:0">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px">
        <div style="font-size:13px;font-weight:600">Licencias y ausencias</div>
        <button class="page-btn" style="padding:7px 12px" onclick="abrirFormAusencia()"><i class="ti ti-plus" aria-hidden="true"></i> Registrar</button>
      </div>
      <div style="padding:10px 18px;font-size:12px;color:var(--text-2);border-bottom:1px solid var(--border)">Mientras alguien está ausente no se aprueban vacaciones de otros. En el portal sus compañeros solo ven "Ausente", sin el motivo.</div>
      ${vigentesYFuturas.length ? vigentesYFuturas.map(filaAus).join('') : '<div style="padding:18px;font-size:13px;color:var(--text-3)">No hay licencias ni ausencias vigentes o próximas.</div>'}
      ${pasadas.length ? `<details style="border-top:1px solid var(--border)"><summary style="padding:12px 18px;font-size:12.5px;color:var(--text-2);cursor:pointer">Anteriores (${pasadas.length})</summary>${pasadas.map(filaAus).join('')}</details>` : ''}
    </div>`;

  const tarjetaHoras = htmlTarjetaPermisos(activos);

  const pendPerm = vacPermisos.filter(x => x.estado === 'pendiente').length;
  const pendRec = vacRecuperaciones.filter(x => estadoRecup(x) === 'informada').length;
  cont.innerHTML = `
    <div class="fpp-resumen" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat${ausentesHoy.length ? ' destacado' : ''}"><div class="stat-label">Ausentes hoy</div><div class="stat-val">${ausentesHoy.length}</div><div class="stat-sub">${ausentesHoy.length ? escapeHtml(ausentesHoy.map(a => nombreDe(a.personal_id).split(' ')[0]).join(', ')) : 'nadie'}</div></div>
      <div class="stat"><div class="stat-label">Por revisar</div><div class="stat-val" style="color:${pendPerm + pendRec ? 'var(--amber)' : 'var(--text)'}">${pendPerm + pendRec}</div><div class="stat-sub">${pendPerm} permiso${pendPerm === 1 ? '' : 's'} · ${pendRec} recuperaci${pendRec === 1 ? 'ón' : 'ones'}</div></div>
      <div class="stat"><div class="stat-label">Horas por recuperar</div><div class="stat-val">${fmtHoras(activos.reduce((n, p) => n + saldoPermisos(p.id).porRecuperar, 0))}</div><div class="stat-sub">suma del personal activo</div></div>
    </div>
    <div class="vac-dos-columnas">${tarjetaAusencias}${tarjetaHoras}</div>`;
}

function repintarLicencias() {
  renderVacaciones();
  if (typeof renderPersonal === 'function') renderPersonal();
}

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
function abrirFormAusencia(id) {
  const a = id ? vacAusencias.find(x => x.id === id) : null;
  modalLP('lp-ausencia-overlay', a ? 'Licencia o ausencia' : 'Registrar licencia o ausencia', `
    ${campoRRHH('lp-a-persona', 'Trabajador', `<select id="lp-a-persona" style="width:100%"><option value="">Elige…</option>${opcionesTrabajadores(a && a.personal_id)}</select>`)}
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

// ─── Permisos por horas y recuperaciones ───────────────────────────────────
const MODALIDAD_PERMISO = { recuperar: 'A recuperar', descontar: 'Descuento de remuneración' };
const ESTADO_PERMISO = { pendiente: ['Pendiente', 'warn'], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'err'], anulado: ['Anulado', 'neutral'] };
const ESTADO_RECUP = { programada: ['Programada', 'neutral'], informada: ['Por confirmar', 'warn'], confirmada: ['Confirmada', 'ok'], rechazada: ['Rechazada', 'err'] };
const fmtHoras = n => String(redondear(Number(n) || 0)).replace('.', ',') + ' h';
// Cierre de la jornada en la farmacia (hora de Chile): lunes a jueves 17:45, viernes 14:45.
// Una recuperación informada para un día queda "Programada" hasta que termina la
// jornada de ese día; desde ahí pasa a "Por confirmar" y aparece en las alertas.
const CIERRE_JORNADA = { 5: '14:45' };           // viernes; el resto de los días, 17:45
function ahoraChile() {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  return { fecha: f.slice(0, 10), hora: f.slice(11, 16) };
}
function cierreDe(fechaISO) {
  const dia = new Date(fechaISO + 'T12:00:00Z').getUTCDay();   // 0 domingo … 5 viernes
  return CIERRE_JORNADA[dia] || '17:45';
}
// true cuando ya terminó la jornada del día en que dijo que recuperaría.
function recuperacionVencida(r) {
  const a = ahoraChile();
  return r.fecha < a.fecha || (r.fecha === a.fecha && a.hora >= cierreDe(r.fecha));
}
function estadoRecup(r) {
  if (r.estado !== 'informada') return r.estado;
  return recuperacionVencida(r) ? 'informada' : 'programada';
}

// Medio día de permiso: 4 horas fijas para todos (decisión de Seba, 01-12-2026).
const MEDIO_DIA_HORAS = 4;
const jornadaDe = pid => Number((personal.find(x => x.id === pid) || {}).horas_dia) || 8.4;

// Saldo de un trabajador: horas aprobadas "a recuperar" menos recuperaciones confirmadas.
function saldoPermisos(pid) {
  const perm = vacPermisos.filter(x => x.personal_id === pid && x.estado === 'aprobado');
  const aRecuperar = redondear(perm.filter(x => x.modalidad === 'recuperar').reduce((n, x) => n + Number(x.horas), 0));
  const recuperadas = redondear(vacRecuperaciones.filter(x => x.personal_id === pid && x.estado === 'confirmada').reduce((n, x) => n + Number(x.horas), 0));
  const porConfirmar = redondear(vacRecuperaciones.filter(x => x.personal_id === pid && estadoRecup(x) === 'informada').reduce((n, x) => n + Number(x.horas), 0));
  const programadas = redondear(vacRecuperaciones.filter(x => x.personal_id === pid && estadoRecup(x) === 'programada').reduce((n, x) => n + Number(x.horas), 0));
  const mes = vacHoy().slice(0, 7);
  const descontarMes = redondear(perm.filter(x => x.modalidad === 'descontar' && x.fecha.slice(0, 7) === mes).reduce((n, x) => n + Number(x.horas), 0));
  return { aRecuperar, recuperadas, porRecuperar: redondear(aRecuperar - recuperadas), porConfirmar, programadas, descontarMes };
}

// Para la lista de alertas del Resumen de Vacaciones.
function alertasPermisos() {
  const out = [];
  vacPermisos.filter(x => x.estado === 'pendiente').forEach(x => out.push({ tipo: 'warn',
    texto: `<strong>${escapeHtml(nombreDe(x.personal_id))}</strong> pide permiso por ${fmtHoras(x.horas)} el ${fDate(x.fecha)} (${MODALIDAD_PERMISO[x.modalidad].toLowerCase()}).`,
    onclick: `abrirPermisosTrabajador(${x.personal_id})` }));
  vacRecuperaciones.filter(x => estadoRecup(x) === 'informada').forEach(x => out.push({ tipo: 'warn',
    texto: `<strong>${escapeHtml(nombreDe(x.personal_id))}</strong> dijo que recuperaría ${fmtHoras(x.horas)} el ${fDate(x.fecha)}: confirma si realmente se hizo.`,
    onclick: `abrirPermisosTrabajador(${x.personal_id})` }));
  return out;
}

function htmlTarjetaPermisos(activos) {
  return `
    <div class="table-card" style="padding:0">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div style="font-size:13px;font-weight:600">Permisos por horas</div>
        <div style="display:flex;gap:6px">
          <button class="page-btn" style="padding:7px 12px" onclick="abrirFormPermiso()"><i class="ti ti-plus" aria-hidden="true"></i> Permiso</button>
          <button class="page-btn" style="padding:7px 12px" onclick="abrirFormRecuperacion()"><i class="ti ti-plus" aria-hidden="true"></i> Recuperación</button>
        </div>
      </div>
      <div style="padding:10px 18px;font-size:12px;color:var(--text-2);border-bottom:1px solid var(--border)">Cada permiso se <strong>recupera</strong> otro día o se <strong>descuenta de la remuneración</strong>; nunca de las vacaciones. El trabajador informa en el portal qué día recupera y cuántas horas, y tú lo confirmas.</div>
      ${activos.map(p => {
        const s = saldoPermisos(p.id);
        const pend = vacPermisos.filter(x => x.personal_id === p.id && x.estado === 'pendiente').length
                   + vacRecuperaciones.filter(x => x.personal_id === p.id && estadoRecup(x) === 'informada').length;
        const partes = [];
        partes.push(s.porRecuperar > 0 ? `<strong style="color:var(--amber)">debe recuperar ${fmtHoras(s.porRecuperar)}</strong>` : 'sin horas por recuperar');
        if (s.porConfirmar) partes.push(`${fmtHoras(s.porConfirmar)} por confirmar`);
        if (s.programadas) partes.push(`${fmtHoras(s.programadas)} programadas`);
        if (s.descontarMes) partes.push(`${fmtHoras(s.descontarMes)} a descontar este mes`);
        return `<div class="vac-alerta" onclick="abrirPermisosTrabajador(${p.id})">
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:500">${escapeHtml(p.nombre)}</div>
            <div style="font-size:11.5px;color:var(--text-2);margin-top:2px">${partes.join(' · ')}</div>
          </div>
          ${pend ? `<span class="badge-estado warn" style="flex-shrink:0;white-space:nowrap">${pend} por revisar</span>` : ''}
          <i class="ti ti-chevron-right" style="color:var(--text-3)" aria-hidden="true"></i>
        </div>`;
      }).join('')}
    </div>`;
}

// Formulario de permiso (lo registrado por la oficina queda aprobado).
function abrirFormPermiso(pid) {
  modalLP('lp-permiso-overlay', 'Registrar permiso por horas', `
    ${campoRRHH('lp-p-persona', 'Trabajador', `<select id="lp-p-persona" style="width:100%"><option value="">Elige…</option>${opcionesTrabajadores(pid || null)}</select>`)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campoRRHH('lp-p-fecha', 'Día del permiso', `<input type="date" id="lp-p-fecha" value="${vacHoy()}">`)}
      ${campoRRHH('lp-p-horas', 'Horas', `<input type="number" id="lp-p-horas" min="0.5" max="12" step="0.5" placeholder="Ej. 2" style="padding-left:12px">`)}
    </div>
    <div style="display:flex;gap:8px;margin:-4px 0 14px;align-items:center;flex-wrap:wrap">
      <button class="page-btn" type="button" onclick="lpMedioDia()">Medio día</button>
      <span id="lp-p-ayuda" style="font-size:12px;color:var(--text-2)">Medio día = ${fmtHoras(MEDIO_DIA_HORAS)}</span>
    </div>
    ${campoRRHH('lp-p-modalidad', 'Esas horas…', `<select id="lp-p-modalidad" style="width:100%">
      <option value="recuperar">Se recuperarán otro día</option><option value="descontar">Se descontarán de la remuneración</option></select>`)}
    ${campoRRHH('lp-p-motivo', 'Motivo (opcional)', `<input type="text" id="lp-p-motivo" placeholder="Ej. trámite, control médico" style="padding-left:12px">`)}
    ${botonesLP('guardarPermiso(this)')}`);
}
function lpMedioDia() { document.getElementById('lp-p-horas').value = MEDIO_DIA_HORAS; }
async function guardarPermiso(btn) {
  const pid = Number(document.getElementById('lp-p-persona').value);
  const fecha = document.getElementById('lp-p-fecha').value;
  const horas = Number(document.getElementById('lp-p-horas').value);
  if (!pid) return errorLP('Elige al trabajador.');
  if (!fecha) return errorLP('Indica el día del permiso.');
  if (!(horas > 0 && horas <= 12)) return errorLP('Indica las horas (entre 0,5 y 12).');
  btn.disabled = true;
  try {
    const u = usuarioActualVac();
    const res = await sb('permisos_horas', { method: 'POST', body: JSON.stringify({ personal_id: pid, fecha, horas,
      modalidad: document.getElementById('lp-p-modalidad').value, motivo: document.getElementById('lp-p-motivo').value.trim() || null,
      estado: 'aprobado', origen: 'app', creado_por: u, actualizado_por: u }) });
    if (!res.ok) throw new Error((await res.text()) || 'No se pudo guardar.');
    await cargarAusenciasYHoras();
    cerrarTodosLosModales(); repintarLicencias();
    toast('Permiso registrado');
  } catch (e) { errorLP(e.message); btn.disabled = false; }
}

// Formulario de recuperación (lo registrado por la oficina queda confirmado).
function abrirFormRecuperacion(pid) {
  modalLP('lp-recup-overlay', 'Registrar horas recuperadas', `
    ${campoRRHH('lp-r-persona', 'Trabajador', `<select id="lp-r-persona" style="width:100%"><option value="">Elige…</option>${opcionesTrabajadores(pid || null)}</select>`)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campoRRHH('lp-r-fecha', 'Día en que recuperó', `<input type="date" id="lp-r-fecha" value="${vacHoy()}">`)}
      ${campoRRHH('lp-r-horas', 'Horas recuperadas', `<input type="number" id="lp-r-horas" min="0.5" max="12" step="0.5" placeholder="Ej. 1,5" style="padding-left:12px">`)}
    </div>
    ${campoRRHH('lp-r-detalle', 'Detalle (opcional)', `<input type="text" id="lp-r-detalle" placeholder="Ej. se quedó hasta las 20:00" style="padding-left:12px">`)}
    <div id="lp-r-saldo" style="font-size:12.5px;color:var(--text-2);margin-bottom:12px"></div>
    ${botonesLP('guardarRecuperacion(this)')}`);
  const saldo = () => { const id = Number(document.getElementById('lp-r-persona').value);
    const horas = Number(document.getElementById('lp-r-horas').value) || 0;
    const box = document.getElementById('lp-r-saldo');
    box.innerHTML = id ? `Debe recuperar ${fmtHoras(saldoPermisos(id).porRecuperar)}.` + avisoLimiteDiario(id, horas) : ''; };
  ['lp-r-persona', 'lp-r-horas'].forEach(x => document.getElementById(x).addEventListener('input', saldo)); saldo();
}
async function guardarRecuperacion(btn) {
  const pid = Number(document.getElementById('lp-r-persona').value);
  const fecha = document.getElementById('lp-r-fecha').value;
  const horas = Number(document.getElementById('lp-r-horas').value);
  if (!pid) return errorLP('Elige al trabajador.');
  if (!fecha) return errorLP('Indica el día.');
  if (!(horas > 0 && horas <= 12)) return errorLP('Indica las horas (entre 0,5 y 12).');
  btn.disabled = true;
  try {
    const u = usuarioActualVac();
    const res = await sb('permisos_recuperaciones', { method: 'POST', body: JSON.stringify({ personal_id: pid, fecha, horas,
      detalle: document.getElementById('lp-r-detalle').value.trim() || null, estado: 'confirmada', origen: 'app', creado_por: u, actualizado_por: u }) });
    if (!res.ok) throw new Error((await res.text()) || 'No se pudo guardar.');
    await cargarAusenciasYHoras();
    cerrarTodosLosModales(); repintarLicencias();
    toast('Recuperación registrada');
  } catch (e) { errorLP(e.message); btn.disabled = false; }
}

// Detalle de un trabajador: sus permisos y recuperaciones, con las acciones.
function abrirPermisosTrabajador(pid) {
  const s = saldoPermisos(pid);
  const perm = vacPermisos.filter(x => x.personal_id === pid);
  const rec = vacRecuperaciones.filter(x => x.personal_id === pid);
  const badge = ([t, c]) => `<span class="badge-estado ${c}">${t}</span>`;
  const filaPerm = x => `<tr style="cursor:default">
      <td style="white-space:nowrap">${fDate(x.fecha)}</td><td style="text-align:center">${fmtHoras(x.horas)}</td>
      <td style="font-size:12px">${MODALIDAD_PERMISO[x.modalidad]}${x.motivo ? `<div style="color:var(--text-3)">${escapeHtml(x.motivo)}</div>` : ''}${x.origen === 'portal' ? '<div style="color:var(--text-3)">Pedido desde el portal</div>' : ''}${x.respuesta ? `<div style="color:var(--text-3)">Respuesta: ${escapeHtml(x.respuesta)}</div>` : ''}</td>
      <td>${badge(ESTADO_PERMISO[x.estado])}</td>
      <td style="text-align:right;white-space:nowrap">${x.estado === 'pendiente' ? `
        <button class="page-btn" style="color:var(--green)" onclick="cambiarPermiso(${x.id}, 'aprobado', ${pid}, this)">Aprobar</button>
        <button class="page-btn" style="color:var(--red)" onclick="cambiarPermiso(${x.id}, 'rechazado', ${pid}, this)">Rechazar</button>`
        : x.estado === 'aprobado' ? `<button class="page-btn" onclick="cambiarPermiso(${x.id}, 'anulado', ${pid}, this)">Anular</button>` : ''}</td>
    </tr>`;
  const filaRec = x => `<tr style="cursor:default">
      <td style="white-space:nowrap">${fDate(x.fecha)}</td><td style="text-align:center">${fmtHoras(x.horas)}</td>
      <td style="font-size:12px">${escapeHtml(x.detalle || '—')}${x.origen === 'portal' ? '<div style="color:var(--text-3)">Informada desde el portal</div>' : ''}</td>
      <td>${badge(ESTADO_RECUP[estadoRecup(x)])}${estadoRecup(x) === 'programada' ? `<div style="font-size:11px;color:var(--text-3);margin-top:2px">se confirma después de las ${cierreDe(x.fecha)}</div>` : ''}</td>
      <td style="text-align:right;white-space:nowrap">${estadoRecup(x) === 'informada' ? `
        <button class="page-btn" style="color:var(--green)" onclick="cambiarRecuperacion(${x.id}, 'confirmada', ${pid}, this)">Confirmar</button>
        <button class="page-btn" style="color:var(--red)" onclick="cambiarRecuperacion(${x.id}, 'rechazada', ${pid}, this)">Rechazar</button>`
        : estadoRecup(x) === 'programada' ? `<button class="page-btn" style="color:var(--red)" onclick="cambiarRecuperacion(${x.id}, 'rechazada', ${pid}, this)">Rechazar</button>`
        : `<button class="page-btn" style="color:var(--red)" onclick="borrarRecuperacion(${x.id}, ${pid}, this)" title="Borrar">✕</button>`}</td>
    </tr>`;
  const tabla = (filas, vacio) => `<div class="table-card" style="margin-bottom:14px"><table>
      <thead><tr><th>Día</th><th style="text-align:center">Horas</th><th>Detalle</th><th>Estado</th><th></th></tr></thead>
      <tbody>${filas || `<tr style="cursor:default"><td colspan="5" style="color:var(--text-3)">${vacio}</td></tr>`}</tbody></table></div>`;
  modalLP('lp-perm-trab-overlay', escapeHtml(nombreDe(pid)) + ' · permisos por horas', `
    <div class="fpp-resumen" style="grid-template-columns:repeat(3,1fr);margin-bottom:14px">
      <div class="stat"><div class="stat-label">Debe recuperar</div><div class="stat-val" style="color:${s.porRecuperar > 0 ? 'var(--amber)' : 'var(--text)'}">${fmtHoras(s.porRecuperar)}</div><div class="stat-sub">${fmtHoras(s.aRecuperar)} pedidas − ${fmtHoras(s.recuperadas)} recuperadas</div></div>
      <div class="stat"><div class="stat-label">Por confirmar</div><div class="stat-val">${fmtHoras(s.porConfirmar)}</div><div class="stat-sub">${s.programadas ? fmtHoras(s.programadas) + ' programadas para días que aún no terminan' : 'días ya terminados'}</div></div>
      <div class="stat"><div class="stat-label">A descontar este mes</div><div class="stat-val">${fmtHoras(s.descontarMes)}</div><div class="stat-sub">de la remuneración</div></div>
    </div>
    <div style="font-size:13px;font-weight:600;margin-bottom:6px">Permisos</div>
    ${tabla(perm.map(filaPerm).join(''), 'Sin permisos registrados.')}
    <div style="font-size:13px;font-weight:600;margin-bottom:6px">Horas recuperadas</div>
    ${tabla(rec.map(filaRec).join(''), 'Sin recuperaciones registradas.')}
    <div id="lp-error" style="display:none;font-size:12px;color:var(--red);margin-bottom:10px"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--border);flex-wrap:wrap">
      <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cerrar</button>
      <button class="page-btn" style="padding:8px 14px" onclick="abrirFormRecuperacion(${pid})">Registrar recuperación</button>
      <button class="page-btn" style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="abrirFormPermiso(${pid})">Registrar permiso</button>
    </div>`);
  const shell = document.querySelector('#lp-perm-trab-overlay .modal-shell');
  if (shell) shell.classList.add('modal-lg');
}

async function cambiarPermiso(id, estado, pid, btn) {
  let respuesta = null;
  if (estado === 'rechazado') { respuesta = prompt('Motivo del rechazo (lo verá el trabajador):'); if (respuesta === null) return; }
  if (estado === 'anulado' && !confirm('¿Anular este permiso aprobado?')) return;
  btn.disabled = true;
  const res = await sb(`permisos_horas?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ estado, respuesta: (respuesta || '').trim() || null,
    actualizado_por: usuarioActualVac(), updated_at: new Date().toISOString() }) });
  if (!res.ok) { errorLP('No se pudo guardar.'); btn.disabled = false; return; }
  await cargarAusenciasYHoras(); repintarLicencias(); abrirPermisosTrabajador(pid);
  toast(estado === 'aprobado' ? 'Permiso aprobado' : estado === 'rechazado' ? 'Permiso rechazado' : 'Permiso anulado');
}
async function cambiarRecuperacion(id, estado, pid, btn) {
  let respuesta = null;
  if (estado === 'rechazada') { respuesta = prompt('Motivo (lo verá el trabajador):'); if (respuesta === null) return; }
  btn.disabled = true;
  const res = await sb(`permisos_recuperaciones?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ estado, respuesta: (respuesta || '').trim() || null,
    actualizado_por: usuarioActualVac(), updated_at: new Date().toISOString() }) });
  if (!res.ok) { errorLP('No se pudo guardar.'); btn.disabled = false; return; }
  await cargarAusenciasYHoras(); repintarLicencias(); abrirPermisosTrabajador(pid);
  toast(estado === 'confirmada' ? 'Recuperación confirmada' : 'Recuperación rechazada');
}
async function borrarRecuperacion(id, pid, btn) {
  if (!confirm('¿Borrar este registro de horas recuperadas?')) return;
  btn.disabled = true;
  const res = await sb(`permisos_recuperaciones?id=eq.${id}`, { method: 'DELETE' });
  if (!res.ok) { errorLP('No se pudo borrar.'); btn.disabled = false; return; }
  await cargarAusenciasYHoras(); repintarLicencias(); abrirPermisosTrabajador(pid);
  toast('Registro borrado');
}

// ─── Cumplimiento legal (pedido de Seba, 01-12-2026) ───────────────────────

// Art. 28 del Código del Trabajo: la jornada ordinaria no puede pasar de 10
// horas por día. Las horas que compensan un permiso (art. 32, inciso final)
// se suman a la jornada de ese día, así que se avisa si la superarían.
const JORNADA_MAX_DIA = 10;            // límite legal (art. 28), queda en el POS
const RECUPERACION_MAX_DIA = 0.5;      // regla interna del recetario: media hora extra por día (POS 5.7)
function avisoLimiteDiario(pid, horas) {
  if (!horas || horas <= RECUPERACION_MAX_DIA) return '';
  return `<div style="background:var(--amber-light);border:1px solid var(--amber);border-radius:var(--radius);padding:9px 12px;margin-top:8px;color:var(--amber)">
    En el recetario se recupera como máximo <strong>media hora extra por día</strong> (POS-AD-28, 5.7). ${fmtHoras(horas)} en un día supera esa regla: conviene repartirlas en varios días.</div>`;
}

// Trabajadores con historial: no se eliminan (se conservan 5 años).
function tieneHistorialRRHH(pid) {
  return vacSolicitudes.some(s => s.personal_id === pid) || vacPeriodos.some(p => p.personal_id === pid)
    || vacPermisos.some(x => x.personal_id === pid) || vacRecuperaciones.some(x => x.personal_id === pid)
    || vacAusencias.some(x => x.personal_id === pid);
}

// Hojas extra del Excel de vacaciones.
function hojasLicenciasPermisos(libro) {
  const rut = id => (personal.find(p => p.id === id) || {}).rut || '';
  const hoja = (nombre, filas) => XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas.length ? filas : [{ '': 'Sin registros' }]), nombre);
  hoja('Licencias y ausencias', vacAusencias.map(a => ({ 'Trabajador': nombreDe(a.personal_id), 'RUT': rut(a.personal_id),
    'Tipo': TIPOS_AUSENCIA[a.tipo] || a.tipo, 'Desde': a.fecha_inicio, 'Hasta': a.fecha_fin, 'Observación': a.observacion || '', 'Registrado por': a.creado_por || '' })));
  hoja('Permisos por horas', vacPermisos.map(x => ({ 'Trabajador': nombreDe(x.personal_id), 'RUT': rut(x.personal_id), 'Día': x.fecha, 'Horas': Number(x.horas),
    'Modalidad': MODALIDAD_PERMISO[x.modalidad], 'Estado': ESTADO_PERMISO[x.estado][0], 'Motivo': x.motivo || '', 'Pedido desde': x.origen === 'portal' ? 'Portal (por escrito del trabajador)' : 'Oficina',
    'Respuesta': x.respuesta || '', 'Pedido por': x.creado_por || '', 'Revisado por': x.actualizado_por || '' })));
  hoja('Horas recuperadas', vacRecuperaciones.map(x => ({ 'Trabajador': nombreDe(x.personal_id), 'RUT': rut(x.personal_id), 'Día': x.fecha, 'Horas': Number(x.horas),
    'Estado': ESTADO_RECUP[x.estado][0], 'Detalle': x.detalle || '', 'Informado desde': x.origen === 'portal' ? 'Portal' : 'Oficina', 'Revisado por': x.actualizado_por || '' })));
  hoja('Saldo de horas', personal.filter(p => p.estado === 'activo').map(p => { const s = saldoPermisos(p.id);
    return { 'Trabajador': p.nombre, 'RUT': p.rut || '', 'Horas a recuperar (aprobadas)': s.aRecuperar, 'Horas recuperadas (confirmadas)': s.recuperadas,
      'Debe recuperar': s.porRecuperar, 'Por confirmar': s.porConfirmar, 'A descontar este mes': s.descontarMes }; }));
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
