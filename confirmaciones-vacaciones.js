// ═══════════════════════════════════════════════════════════════════════════
// CONFIRMACIONES DE VACACIONES FIRMADAS (pedido de Seba, 02-12-2026)
//
// Al volver de vacaciones, el trabajador firma la Confirmación RE-AD-28
// (botón Comprobante). La oficina la escanea o fotografía y la sube aquí:
//  · Pestaña Vacaciones › "Confirmaciones": las que faltan por subir y todas
//    las ya subidas (ver, descargar, borrar).
//  · Resumen › Alertas: "Las vacaciones de X terminaron ayer: falta subir la
//    confirmación firmada". El aviso se va solo cuando se sube el documento.
//  · Detalle de una solicitud aprobada: botón para subirla o verla.
//  · Portal del trabajador: sección "Mis confirmaciones firmadas".
//
// Los archivos van a la carpeta privada `vacaciones-confirmaciones` de
// Supabase, en una subcarpeta por trabajador (<id del trabajador>/archivo).
// La base solo deja que cada trabajador lea su propia subcarpeta.
// Tabla y reglas: supabase/migrations/20261202_confirmaciones_vacaciones.sql.
// ═══════════════════════════════════════════════════════════════════════════

const CONF_BUCKET = 'vacaciones-confirmaciones';
const CONF_MAX_MB = 10;
// Se avisa por las vacaciones aprobadas que terminaron desde esta fecha: las
// de antes de 2026 no tienen confirmación que subir.
const CONF_AVISAR_DESDE = '2026-01-01';
let vacConfirmaciones = [];

// Se llama desde cargarAusenciasYHoras (licencias-permisos.js). Si la tabla
// todavía no existe, queda vacía sin romper nada.
async function cargarConfirmacionesVac() {
  try { vacConfirmaciones = await fetchAllSilencioso('vacaciones_confirmaciones', 'select=*&order=fecha_inicio.desc,id.desc'); }
  catch (e) { vacConfirmaciones = []; }
}

const confDe = solId => vacConfirmaciones.find(c => c.solicitud_id === solId) || null;

// Vacaciones aprobadas ya terminadas sin su confirmación firmada. Si se subió
// una confirmación sin ligarla a la solicitud pero con las mismas fechas del
// mismo trabajador, también cuenta como subida.
function confirmacionesPorSubir() {
  const hoy = vacHoy();
  return vacSolicitudes
    .filter(s => s.estado === 'aprobado' && s.fecha_fin < hoy && s.fecha_fin >= CONF_AVISAR_DESDE)
    .filter(s => !confDe(s.id) && !vacConfirmaciones.some(c => !c.solicitud_id && c.personal_id === s.personal_id
      && c.fecha_inicio <= s.fecha_fin && c.fecha_fin >= s.fecha_inicio))
    .sort((a, b) => b.fecha_fin.localeCompare(a.fecha_fin));
}

// "ayer", "anteayer" o "el lunes 30-11 (hace 3 días)".
function confCuandoTermino(fin) {
  const dias = -diasHasta(fin);
  if (dias === 1) return 'ayer';
  if (dias === 2) return 'anteayer';
  const dia = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][vacFecha(fin).getDay()];
  return `el ${dia} ${fDate(fin)} (hace ${dias} días)`;
}

// Para la lista de alertas del Resumen de Vacaciones.
function alertasConfirmaciones() {
  return confirmacionesPorSubir().map(s => ({ tipo: 'warn',
    texto: `Las vacaciones de <strong>${escapeHtml(nombreDe(s.personal_id))}</strong> terminaron ${confCuandoTermino(s.fecha_fin)}: falta subir la <strong>confirmación firmada</strong>.`,
    onclick: `abrirSubirConfirmacion({ solicitudId: ${s.id} })` }));
}

// ─── Pestaña "Confirmaciones" ──────────────────────────────────────────────
let confFiltroPersona = '';
function renderVacConfirmaciones(cont) {
  const porSubir = confirmacionesPorSubir();
  const lista = vacConfirmaciones.filter(c => !confFiltroPersona || c.personal_id === Number(confFiltroPersona));
  const anio = vacHoy().slice(0, 4);
  const delAnio = vacConfirmaciones.filter(c => c.fecha_fin.slice(0, 4) === anio).length;

  const tarjetaPorSubir = `
    <div class="table-card" style="padding:0">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border);font-size:13px;font-weight:600">Por subir</div>
      ${porSubir.length ? porSubir.map(s => `
        <div class="vac-alerta" onclick="abrirSubirConfirmacion({ solicitudId: ${s.id} })">
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:500">${escapeHtml(nombreDe(s.personal_id))}</div>
            <div style="font-size:11.5px;color:var(--text-2);margin-top:2px">${rangoLegible(s.fecha_inicio, s.fecha_fin)} · ${s.dias_habiles} día${Number(s.dias_habiles) === 1 ? '' : 's'} · terminaron ${confCuandoTermino(s.fecha_fin)}</div>
          </div>
          <span style="flex-shrink:0;white-space:nowrap;font-size:11.5px;font-weight:600;color:var(--amber)">Falta firmada</span>
          <i class="ti ti-upload" style="color:var(--text-3)" aria-hidden="true"></i>
        </div>`).join('')
      : '<div style="padding:18px;font-size:13px;color:var(--text-3)">Todas las vacaciones terminadas tienen su confirmación subida.</div>'}
      <div style="padding:10px 18px;font-size:11.5px;color:var(--text-3);border-top:1px solid var(--border)">Aparecen las vacaciones aprobadas en la app que ya terminaron. Imprime el comprobante desde la solicitud, fírmenlo al regreso y súbelo escaneado o como foto.</div>
    </div>`;

  const tarjetaSubidas = `
    <div class="table-card" style="padding:0">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div style="font-size:13px;font-weight:600">Confirmaciones firmadas</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <select onchange="confFiltroPersona=this.value;renderVacaciones()" aria-label="Filtrar por trabajador" style="padding:6px 8px">
            <option value="">Todo el personal</option>
            ${personal.map(p => `<option value="${p.id}"${String(p.id) === String(confFiltroPersona) ? ' selected' : ''}>${escapeHtml(p.nombre)}</option>`).join('')}
          </select>
          <button class="page-btn" style="padding:7px 12px" onclick="abrirSubirConfirmacion({})"><i class="ti ti-upload" aria-hidden="true"></i> Subir confirmación</button>
        </div>
      </div>
      ${lista.length ? lista.map(c => `
        <div class="vac-alerta" style="cursor:default">
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:500">${escapeHtml(nombreDe(c.personal_id))}</div>
            <div style="font-size:11.5px;color:var(--text-2);margin-top:2px">${rangoLegible(c.fecha_inicio, c.fecha_fin)}${c.dias_habiles != null ? ` · ${String(Number(c.dias_habiles)).replace('.', ',')} día${Number(c.dias_habiles) === 1 ? '' : 's'}` : ''}${c.solicitud_id ? '' : ' · sin solicitud en la app'}</div>
            <div style="font-size:11px;color:var(--text-3);margin-top:2px">Subida el ${fDate(String(c.created_at).slice(0, 10))}${c.creado_por ? ' por ' + escapeHtml(c.creado_por) : ''}${c.observacion ? ' · ' + escapeHtml(c.observacion) : ''}</div>
          </div>
          <button class="page-btn" style="padding:6px 10px" onclick="verConfirmacion(${c.id})" title="Ver el documento firmado"><i class="ti ti-eye" aria-hidden="true"></i> Ver</button>
          <button class="page-btn" style="padding:6px 10px;color:var(--red)" onclick="borrarConfirmacion(${c.id}, this)" title="Borrar este documento" aria-label="Borrar"><i class="ti ti-trash" aria-hidden="true"></i></button>
        </div>`).join('')
      : `<div style="padding:18px;font-size:13px;color:var(--text-3)">${vacConfirmaciones.length ? 'Este trabajador no tiene confirmaciones subidas.' : 'Todavía no se ha subido ninguna confirmación firmada.'}</div>`}
    </div>`;

  cont.innerHTML = `
    <div class="fpp-resumen" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat"><div class="stat-label">Por subir</div><div class="stat-val" style="color:${porSubir.length ? 'var(--amber)' : 'var(--text)'}">${porSubir.length}</div><div class="stat-sub">vacaciones terminadas sin firmada</div></div>
      <div class="stat"><div class="stat-label">Subidas ${anio}</div><div class="stat-val">${delAnio}</div><div class="stat-sub">confirmaciones de este año</div></div>
      <div class="stat"><div class="stat-label">Total subidas</div><div class="stat-val">${vacConfirmaciones.length}</div><div class="stat-sub">las ve cada trabajador en su portal</div></div>
    </div>
    <div class="vac-dos-columnas">${tarjetaPorSubir}${tarjetaSubidas}</div>`;
}

// Sección de la ficha del trabajador (index.html, abrirPerfilVacaciones): sus
// confirmaciones firmadas, para no tener que buscarlas en la pestaña.
function htmlConfirmacionesTrabajador(pid) {
  const lista = vacConfirmaciones.filter(c => c.personal_id === pid);
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin:0 0 10px;gap:10px;flex-wrap:wrap">
      <div style="font-size:14px;font-weight:600">Confirmaciones firmadas</div>
      <button class="page-btn" onclick="abrirSubirConfirmacion({ pid: ${pid} })"><i class="ti ti-upload" aria-hidden="true"></i> Subir confirmación</button>
    </div>
    ${lista.length ? `<div class="table-card" style="padding:0">${lista.map(c => `
      <div class="vac-alerta" style="cursor:default">
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:500">${rangoLegible(c.fecha_inicio, c.fecha_fin)}${c.dias_habiles != null ? ` · ${String(Number(c.dias_habiles)).replace('.', ',')} día${Number(c.dias_habiles) === 1 ? '' : 's'}` : ''}</div>
          <div style="font-size:11px;color:var(--text-3);margin-top:2px">${escapeHtml(c.nombre_archivo || '')}${c.observacion ? ' · ' + escapeHtml(c.observacion) : ''}</div>
        </div>
        <button class="page-btn" style="padding:6px 10px" onclick="verConfirmacion(${c.id})" title="Ver el documento firmado"><i class="ti ti-eye" aria-hidden="true"></i> Ver</button>
      </div>`).join('')}</div>`
    : '<div class="table-card" style="padding:18px;text-align:center;font-size:13px;color:var(--text-2)">Todavía no tiene confirmaciones firmadas subidas.</div>'}`;
}

// Botón del detalle de una solicitud aprobada (index.html, abrirDetalleSolicitud).
function botonConfirmacionSolicitud(s) {
  if (s.estado !== 'aprobado') return '';
  const c = confDe(s.id);
  if (c) return `<button class="page-btn" style="padding:8px 14px;color:var(--green)" onclick="verConfirmacion(${c.id})" title="Confirmación firmada ya subida"><i class="ti ti-file-check" aria-hidden="true"></i> Ver firmada</button>`;
  if (s.fecha_inicio > vacHoy()) return '';
  return `<button class="page-btn" style="padding:8px 14px" onclick="abrirSubirConfirmacion({ solicitudId: ${s.id} })" title="Subir la confirmación ya firmada"><i class="ti ti-upload" aria-hidden="true"></i> Subir firmada</button>`;
}

// ─── Subir una confirmación ────────────────────────────────────────────────
// Desde una solicitud (viene llena) o suelta, para vacaciones que no están en
// la app (las de 2026 cargadas solo como días usados).
function abrirSubirConfirmacion({ solicitudId, pid }) {
  const sol = solicitudId ? vacSolicitudes.find(s => s.id === solicitudId) : null;
  const persona = sol ? sol.personal_id : (pid || null);
  modalLP('conf-subir-overlay', 'Subir confirmación firmada', `
    <div style="font-size:12.5px;color:var(--text-2);margin-bottom:12px">Sube el comprobante <strong>RE-AD-28 ya firmado</strong> por el trabajador y la empresa (PDF o foto, hasta ${CONF_MAX_MB} MB). El trabajador lo verá en su portal.</div>
    ${campoRRHH('conf-persona', 'Trabajador', `<select id="conf-persona" style="width:100%" onchange="confOpcionesSolicitud()" ${sol ? 'disabled' : ''}><option value="">Elige…</option>${opcionesTrabajadores(persona)}</select>`)}
    ${campoRRHH('conf-sol', 'Vacaciones', `<select id="conf-sol" style="width:100%" onchange="confLlenarFechas()" ${sol ? 'disabled' : ''}></select>`)}
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px">
      ${campoRRHH('conf-desde', 'Desde', `<input type="date" id="conf-desde" style="width:100%">`)}
      ${campoRRHH('conf-hasta', 'Hasta', `<input type="date" id="conf-hasta" style="width:100%">`)}
      ${campoRRHH('conf-dias', 'Días hábiles', `<input type="number" id="conf-dias" min="0" step="0.5" style="width:100%">`)}
    </div>
    ${campoRRHH('conf-archivo', 'Documento firmado', `<input type="file" id="conf-archivo" accept="application/pdf,image/jpeg,image/png" style="width:100%">`)}
    ${campoRRHH('conf-obs', 'Observación (opcional)', `<input type="text" id="conf-obs" maxlength="200" placeholder="Ej.: volvió un día antes" style="width:100%">`)}
    ${botonesLP('guardarConfirmacion(this)')}`);
  confOpcionesSolicitud(solicitudId);
}

// Lista las vacaciones aprobadas del trabajador que aún no tienen confirmación.
function confOpcionesSolicitud(selId) {
  const pid = Number(document.getElementById('conf-persona')?.value);
  const sel = document.getElementById('conf-sol');
  if (!sel) return;
  const sols = pid ? vacSolicitudes.filter(s => s.personal_id === pid && s.estado === 'aprobado' && (!confDe(s.id) || s.id === selId))
    .sort((a, b) => b.fecha_inicio.localeCompare(a.fecha_inicio)) : [];
  sel.innerHTML = sols.map(s => `<option value="${s.id}"${s.id === selId ? ' selected' : ''}>${rangoLegible(s.fecha_inicio, s.fecha_fin)} · ${s.dias_habiles} día${Number(s.dias_habiles) === 1 ? '' : 's'}</option>`).join('')
    + '<option value="">Otras fechas (no están en la app)</option>';
  if (!selId && sols.length) sel.value = String(sols.find(s => s.fecha_fin < vacHoy())?.id || sols[0].id);
  confLlenarFechas();
}
function confLlenarFechas() {
  const id = Number(document.getElementById('conf-sol')?.value);
  const s = id ? vacSolicitudes.find(x => x.id === id) : null;
  ['conf-desde', 'conf-hasta', 'conf-dias'].forEach(k => { const el = document.getElementById(k); if (el) el.disabled = !!s; });
  if (s) {
    document.getElementById('conf-desde').value = s.fecha_inicio;
    document.getElementById('conf-hasta').value = s.fecha_fin;
    document.getElementById('conf-dias').value = s.dias_habiles;
  }
}

// Nombre de archivo seguro para la ruta (sin tildes ni espacios).
function confNombreSeguro(nombre) {
  return String(nombre || 'documento').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').slice(-80) || 'documento';
}
const confUrlObjeto = ruta => `${SUPABASE_URL}/storage/v1/object/${CONF_BUCKET}/${ruta.split('/').map(encodeURIComponent).join('/')}`;
const confCabeceras = extra => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${sesionActual?.access_token || SUPABASE_KEY}`, ...(extra || {}) });

async function guardarConfirmacion(btn) {
  const pid = Number(document.getElementById('conf-persona').value);
  const solId = Number(document.getElementById('conf-sol').value) || null;
  const desde = document.getElementById('conf-desde').value, hasta = document.getElementById('conf-hasta').value;
  const diasTxt = document.getElementById('conf-dias').value;
  const archivo = document.getElementById('conf-archivo').files[0];
  if (!pid) return errorLP('Elige al trabajador.');
  if (!desde || !hasta) return errorLP('Faltan las fechas de las vacaciones.');
  if (hasta < desde) return errorLP('La fecha de término no puede ser anterior a la de inicio.');
  if (!archivo) return errorLP('Elige el documento firmado (PDF o foto).');
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(archivo.type)) return errorLP('El documento debe ser PDF, JPG o PNG.');
  if (archivo.size > CONF_MAX_MB * 1024 * 1024) return errorLP(`El archivo pesa más de ${CONF_MAX_MB} MB. Escanéalo con menor resolución.`);

  btn.disabled = true; btn.textContent = 'Subiendo…';
  const ruta = `${pid}/${desde}_${Date.now()}_${confNombreSeguro(archivo.name)}`;
  try {
    const up = await fetch(confUrlObjeto(ruta), { method: 'POST', headers: confCabeceras({ 'Content-Type': archivo.type, 'x-upsert': 'false' }), body: archivo });
    if (!up.ok) throw new Error('No se pudo subir el archivo (' + up.status + ').');
    const fila = { personal_id: pid, solicitud_id: solId, fecha_inicio: desde, fecha_fin: hasta,
      dias_habiles: diasTxt === '' ? null : Number(diasTxt), archivo: ruta, nombre_archivo: archivo.name.slice(0, 200),
      observacion: document.getElementById('conf-obs').value.trim() || null,
      creado_por: usuarioActualVac(), actualizado_por: usuarioActualVac() };
    const res = await sb('vacaciones_confirmaciones', { method: 'POST', body: JSON.stringify(fila) });
    if (!res.ok) {
      // Sin fila, el archivo quedaría huérfano: se borra.
      fetch(confUrlObjeto(ruta), { method: 'DELETE', headers: confCabeceras() }).catch(() => {});
      const t = await res.text();
      throw new Error(/duplicate|unique/i.test(t) ? 'Esas vacaciones ya tienen una confirmación subida.' : (t || 'No se pudo guardar.'));
    }
    await cargarConfirmacionesVac();
    cerrarTodosLosModales();
    renderVacaciones();
    // Si se subió desde la pestaña Confirmaciones de la ficha, se vuelve ahí.
    if (typeof vacFichaTab !== 'undefined' && vacFichaTab.id === pid && vacFichaTab.tab === 'confirmaciones') abrirPerfilVacaciones(pid);
    toast('Confirmación firmada subida');
  } catch (e) { errorLP(e.message); btn.disabled = false; btn.textContent = 'Guardar'; }
}

// ─── Ver y borrar ──────────────────────────────────────────────────────────
// Se abre la pestaña antes de descargar: si se abre después, el navegador la
// bloquea por no venir directo del clic.
async function abrirDocumentoConfirmacion(ruta, nombre) {
  const w = window.open('', '_blank');
  if (w) w.document.write('<p style="font-family:sans-serif;padding:20px">Abriendo el documento…</p>');
  try {
    const r = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${CONF_BUCKET}/${ruta.split('/').map(encodeURIComponent).join('/')}`, { headers: confCabeceras() });
    if (!r.ok) throw new Error('No se pudo abrir el documento (' + r.status + ').');
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url;
    else { const a = document.createElement('a'); a.href = url; a.download = nombre || 'confirmacion-vacaciones'; a.click(); }
  } catch (e) {
    if (w) w.close();
    toast(e.message, 'err');
  }
}
function verConfirmacion(id) {
  const c = vacConfirmaciones.find(x => x.id === id);
  if (c) abrirDocumentoConfirmacion(c.archivo, c.nombre_archivo);
}

async function borrarConfirmacion(id, btn) {
  const c = vacConfirmaciones.find(x => x.id === id);
  if (!c) return;
  if (!(await confirmModal(`¿Borrar la confirmación firmada de ${nombreDe(c.personal_id)} (${rangoLegible(c.fecha_inicio, c.fecha_fin)})?\n\nEl trabajador dejará de verla en su portal. Queda anotado en el historial.`, { textoOk: 'Borrar' }))) return;
  btn.disabled = true;
  const res = await sb(`vacaciones_confirmaciones?id=eq.${id}`, { method: 'DELETE' });
  if (!res.ok) { toast('No se pudo borrar.', 'err'); btn.disabled = false; return; }
  await fetch(confUrlObjeto(c.archivo), { method: 'DELETE', headers: confCabeceras() }).catch(() => {});
  await cargarConfirmacionesVac();
  renderVacaciones();
  toast('Confirmación borrada');
}

// ─── Portal del trabajador ─────────────────────────────────────────────────
let portalConfirmaciones = [];
async function portalCargarConfirmaciones() {
  try { const r = await rpcVac('portal_mis_confirmaciones', {}); portalConfirmaciones = Array.isArray(r) ? r : []; }
  catch (e) { portalConfirmaciones = []; }
}
function portalSeccionConfirmaciones() {
  const l = portalConfirmaciones;
  return portalDesplegable('confirmaciones', '<i class="ti ti-file-certificate" aria-hidden="true"></i> Mis confirmaciones firmadas',
    l.length ? `${l.length} documento${l.length === 1 ? '' : 's'}` : 'ninguna todavía', `
    ${l.length ? `<div class="portal-tarjeta" style="padding:4px 14px">${l.map(c => `
      <div class="portal-fila-equipo">
        <div style="min-width:0">
          <div style="font-weight:500">${rangoLegible(c.fecha_inicio, c.fecha_fin)}</div>
          <div style="font-size:12px;color:var(--text-3)">${c.dias_habiles != null ? `${String(Number(c.dias_habiles)).replace('.', ',')} día${Number(c.dias_habiles) === 1 ? '' : 's'} hábiles · ` : ''}subida el ${fDate(c.subido)}</div>
        </div>
        <button class="page-btn" style="padding:7px 12px;white-space:nowrap" onclick="portalVerConfirmacion(${c.id})"><i class="ti ti-eye" aria-hidden="true"></i> Ver</button>
      </div>`).join('')}</div>` : '<div class="portal-vacio">Todavía no hay confirmaciones firmadas subidas.</div>'}
    <div class="portal-nota">Es el comprobante que firmas al volver de tus vacaciones. Jefatura lo sube aquí una vez firmado, para que tengas siempre tu copia.</div>`);
}
function portalVerConfirmacion(id) {
  const c = portalConfirmaciones.find(x => x.id === id);
  if (c) abrirDocumentoConfirmacion(c.archivo, c.nombre_archivo);
}
