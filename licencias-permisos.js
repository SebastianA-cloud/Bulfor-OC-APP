// ═══════════════════════════════════════════════════════════════════════════
// RECURSOS HUMANOS — LICENCIAS / AUSENCIAS Y PERMISOS POR HORAS
//
// Pedido de Seba (30-11-2026), reglas del POS-AD-28:
//  · Si hay alguien con licencia médica u otra ausencia, no se aprueban
//    vacaciones en esas fechas. Las ausencias se anotan aquí, salen en el
//    calendario y en los avisos al aprobar, y el portal no deja pedir esas
//    fechas (la regla vive en la base: portal_solicitar).
//  · Permisos por horas o medios días: se anotan aquí y se acumulan. Cada vez
//    que suman una jornada (personal.horas_dia) la base descuenta solo 1 día
//    de vacaciones (vac_registrar_horas → vac_convertir_horas).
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

// Los días que la base arma juntando permisos por horas: la persona trabajó
// ese día, así que no cuentan como "salir de vacaciones" (ni en el
// calendario ni en los choques de fechas).
function esDiaDeHoras(s) { return !!s && s.origen === 'horas'; }

// Se llama desde cargarRRHH y recargarVacaciones. Si las tablas todavía no
// existen (antes de aplicar la migración), deja todo vacío sin romper nada.
async function cargarAusenciasYHoras() {
  try {
    const [aus, hor] = await Promise.all([
      sb('personal_ausencias?select=*&order=fecha_inicio.desc').then(r => r.ok ? r.json() : []),
      fetchAllSilencioso('vacaciones_horas', 'select=*&order=fecha.desc,id.desc'),
    ]);
    vacAusencias = Array.isArray(aus) ? aus : [];
    vacHoras     = Array.isArray(hor) ? hor : [];
  } catch (e) { vacAusencias = []; vacHoras = []; }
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

// Horas sin convertir de un trabajador y su jornada.
function horasAcumuladas(personalId) {
  const p = personal.find(x => x.id === personalId) || {};
  const jornada = Number(p.horas_dia) || 8.4;
  const acumuladas = redondear(vacHoras.filter(h => h.personal_id === personalId && !h.solicitud_id)
    .reduce((s, h) => s + Number(h.horas), 0));
  return { acumuladas, jornada };
}
const fmtHoras = n => String(redondear(Number(n) || 0)).replace('.', ',') + ' h';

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

  const tarjetaHoras = `
    <div class="table-card" style="padding:0">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px">
        <div style="font-size:13px;font-weight:600">Permisos por horas</div>
        <button class="page-btn" style="padding:7px 12px" onclick="abrirFormHoras()"><i class="ti ti-plus" aria-hidden="true"></i> Registrar</button>
      </div>
      <div style="padding:10px 18px;font-size:12px;color:var(--text-2);border-bottom:1px solid var(--border)">Las horas y medios días se acumulan. Al completar una jornada se descuenta 1 día de vacaciones automáticamente (del período más antiguo con saldo).</div>
      ${activos.map(p => {
        const { acumuladas, jornada } = horasAcumuladas(p.id);
        const pct = Math.min(100, Math.round(acumuladas / jornada * 100));
        const dias = vacSolicitudes.filter(s => s.personal_id === p.id && esDiaDeHoras(s) && s.estado === 'aprobado').length;
        return `<div class="vac-alerta" onclick="abrirHorasTrabajador(${p.id})">
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:500">${escapeHtml(p.nombre)}</div>
            <div style="height:6px;background:var(--surface-2,#eee);border-radius:4px;margin-top:6px;overflow:hidden"><div style="height:100%;width:${pct}%;background:var(--accent)"></div></div>
            <div style="font-size:11.5px;color:var(--text-2);margin-top:4px">${fmtHoras(acumuladas)} acumuladas de ${fmtHoras(jornada)}${dias ? ` · ${dias} día${dias === 1 ? '' : 's'} ya descontado${dias === 1 ? '' : 's'}` : ''}</div>
          </div>
          <i class="ti ti-chevron-right" style="color:var(--text-3)" aria-hidden="true"></i>
        </div>`;
      }).join('')}
    </div>`;

  cont.innerHTML = `
    <div class="fpp-resumen" style="grid-template-columns:repeat(2,1fr)">
      <div class="stat${ausentesHoy.length ? ' destacado' : ''}"><div class="stat-label">Ausentes hoy</div><div class="stat-val">${ausentesHoy.length}</div><div class="stat-sub">${ausentesHoy.length ? escapeHtml(ausentesHoy.map(a => nombreDe(a.personal_id).split(' ')[0]).join(', ')) : 'nadie'}</div></div>
      <div class="stat"><div class="stat-label">Horas de permiso acumuladas</div><div class="stat-val">${fmtHoras(activos.reduce((s, p) => s + horasAcumuladas(p.id).acumuladas, 0))}</div><div class="stat-sub">suma del personal activo, aún sin descontar</div></div>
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
    ${campoRRHH('lp-a-obs', 'Observación (solo la ve administración)', `<input type="text" id="lp-a-obs" value="${escapeHtml((a && a.observacion) || '')}" placeholder="Ej. N° de licencia" style="padding-left:12px">`)}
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

// ─── Permisos por horas ────────────────────────────────────────────────────
function abrirFormHoras(personalId) {
  const pid = personalId || null;
  const p = pid ? personal.find(x => x.id === pid) : null;
  const jornada = p ? Number(p.horas_dia) || 8.4 : 8.4;
  modalLP('lp-horas-overlay', 'Registrar permiso por horas', `
    ${campoRRHH('lp-h-persona', 'Trabajador', `<select id="lp-h-persona" style="width:100%"><option value="">Elige…</option>${opcionesTrabajadores(pid)}</select>`)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campoRRHH('lp-h-fecha', 'Fecha', `<input type="date" id="lp-h-fecha" value="${vacHoy()}">`)}
      ${campoRRHH('lp-h-horas', 'Horas', `<input type="number" id="lp-h-horas" min="0.25" max="12" step="0.25" placeholder="Ej. 2" style="padding-left:12px">`)}
    </div>
    <div style="display:flex;gap:8px;margin:-4px 0 14px">
      <button class="page-btn" type="button" onclick="lpMedioDia()">Medio día</button>
      <span id="lp-h-ayuda" style="font-size:12px;color:var(--text-2);align-self:center">Jornada: ${fmtHoras(jornada)} · medio día = ${fmtHoras(jornada / 2)}</span>
    </div>
    ${campoRRHH('lp-h-motivo', 'Motivo (opcional)', `<input type="text" id="lp-h-motivo" placeholder="Ej. trámite, control médico" style="padding-left:12px">`)}
    <div id="lp-h-resumen" style="font-size:12.5px;color:var(--text-2);margin-bottom:12px"></div>
    ${botonesLP('guardarHoras(this)')}`);
  const resumen = () => {
    const id = Number(document.getElementById('lp-h-persona').value);
    const box = document.getElementById('lp-h-resumen');
    if (!id) { box.textContent = ''; return; }
    const { acumuladas, jornada } = horasAcumuladas(id);
    const nuevas = Number(document.getElementById('lp-h-horas').value) || 0;
    const total = redondear(acumuladas + nuevas);
    document.getElementById('lp-h-ayuda').textContent = `Jornada: ${fmtHoras(jornada)} · medio día = ${fmtHoras(jornada / 2)}`;
    box.innerHTML = `Lleva ${fmtHoras(acumuladas)} acumuladas.${nuevas ? ` Con este permiso quedaría en ${fmtHoras(total)}` + (total >= jornada ? ` y <strong>se descontará ${Math.floor(total / jornada)} día${Math.floor(total / jornada) === 1 ? '' : 's'} de vacaciones</strong>.` : '.') : ''}`;
  };
  ['lp-h-persona', 'lp-h-horas'].forEach(x => document.getElementById(x).addEventListener('input', resumen));
  resumen();
}
function lpMedioDia() {
  const id = Number(document.getElementById('lp-h-persona').value);
  const jornada = id ? horasAcumuladas(id).jornada : 8.4;
  const el = document.getElementById('lp-h-horas');
  el.value = redondear(jornada / 2);
  el.dispatchEvent(new Event('input'));
}

async function guardarHoras(btn) {
  const pid = Number(document.getElementById('lp-h-persona').value);
  const fecha = document.getElementById('lp-h-fecha').value;
  const horas = Number(document.getElementById('lp-h-horas').value);
  if (!pid) return errorLP('Elige al trabajador.');
  if (!fecha) return errorLP('Indica la fecha.');
  if (!(horas > 0 && horas <= 12)) return errorLP('Indica las horas (entre 0,25 y 12).');
  btn.disabled = true;
  try {
    const r = await rpcVac('vac_registrar_horas', { p_personal_id: pid, p_fecha: fecha, p_horas: horas,
      p_motivo: document.getElementById('lp-h-motivo').value.trim() || null, p_usuario: usuarioActualVac() });
    await recargarVacaciones();
    cerrarTodosLosModales(); repintarLicencias();
    if (r && r.aviso) toast(r.aviso, 'err');
    else if (r && r.dias_descontados) toast(`Permiso registrado: se descontó ${r.dias_descontados} día de vacaciones`);
    else toast('Permiso registrado');
  } catch (e) { errorLP(e.message); btn.disabled = false; }
}

// Detalle de las horas de un trabajador.
function abrirHorasTrabajador(pid) {
  const lista = vacHoras.filter(h => h.personal_id === pid);
  const { acumuladas, jornada } = horasAcumuladas(pid);
  const pend = lista.filter(h => !h.solicitud_id), usadas = lista.filter(h => h.solicitud_id);
  const fila = h => `<tr style="cursor:default">
      <td style="white-space:nowrap">${fDate(h.fecha)}</td>
      <td style="text-align:center">${fmtHoras(h.horas)}</td>
      <td style="font-size:12px;color:var(--text-2)">${escapeHtml(h.motivo || '—')}</td>
      <td style="text-align:right"><button class="page-btn" style="color:var(--red)" onclick="borrarHoras(${h.id}, ${pid}, this)" title="Borrar">✕</button></td>
    </tr>`;
  modalLP('lp-horas-trab-overlay', escapeHtml(nombreDe(pid)) + ' · permisos por horas', `
    <div style="font-size:13px;margin-bottom:12px">Acumuladas: <strong>${fmtHoras(acumuladas)}</strong> de ${fmtHoras(jornada)} (jornada). Al completar la jornada se descuenta 1 día de vacaciones.</div>
    <div class="table-card" style="margin-bottom:12px"><table>
      <thead><tr><th>Fecha</th><th style="text-align:center">Horas</th><th>Motivo</th><th></th></tr></thead>
      <tbody>${pend.length ? pend.map(fila).join('') : '<tr style="cursor:default"><td colspan="4" style="color:var(--text-3)">Sin horas acumuladas.</td></tr>'}</tbody></table></div>
    ${usadas.length ? `<details style="margin-bottom:12px"><summary style="font-size:12.5px;color:var(--text-2);cursor:pointer">Ya descontadas como días de vacaciones (${usadas.length})</summary>
      <div class="table-card" style="margin-top:8px"><table><tbody>${usadas.map(fila).join('')}</tbody></table></div>
      <div style="font-size:11.5px;color:var(--text-3);margin-top:6px">Si borras una de estas, el día descontado se anula y las demás horas vuelven a quedar acumuladas.</div></details>` : ''}
    <div id="lp-error" style="display:none;font-size:12px;color:var(--red);margin-bottom:10px"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--border)">
      <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cerrar</button>
      <button class="page-btn" style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="abrirFormHoras(${pid})">Registrar permiso</button>
    </div>`);
}

async function borrarHoras(id, pid, btn) {
  const h = vacHoras.find(x => x.id === id);
  const msg = h && h.solicitud_id
    ? '¿Borrar este permiso? Ya formaba parte de un día de vacaciones descontado: ese día se anulará y se volverá a calcular.'
    : '¿Borrar este permiso por horas?';
  if (!confirm(msg)) return;
  btn.disabled = true;
  try {
    await rpcVac('vac_borrar_horas', { p_id: id, p_usuario: usuarioActualVac() });
    await recargarVacaciones();
    repintarLicencias();
    abrirHorasTrabajador(pid);
    toast('Permiso borrado');
  } catch (e) { errorLP(e.message); btn.disabled = false; }
}
