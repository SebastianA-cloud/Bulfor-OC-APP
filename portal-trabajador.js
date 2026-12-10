// ═══════════════════════════════════════════════════════════════════════════
// PORTAL DEL TRABAJADOR — "Mis vacaciones"
//
// Una cuenta con rol "trabajador" (app_metadata.rol, que solo el servidor
// puede escribir) NO entra a la app de la oficina: al iniciar sesión,
// arrancarApp() la desvía aquí y no se carga nada más (ni OC, ni facturas,
// ni recetario). Además la base de datos la bloquea de verdad: una política
// restrictiva `sin_trabajadores` en todas las tablas. El trabajador solo usa
// cuatro funciones de la base (portal_mis_datos, portal_calendario,
// portal_solicitar, portal_anular), que entregan SU información.
//
// Para no duplicar cálculos, el portal llena los mismos arreglos del módulo
// de RR.HH. de index.html (personal, vacPeriodos, vacSolicitudes,
// vacDistribucion, feriados) solo con los datos del trabajador, y reutiliza
// saldoDeTrabajador(), diasHabilesEntre(), rangoLegible(), etc. Así el saldo
// que ve el trabajador es exactamente el mismo que ve Sebastián.
//
// Al final del archivo están las piezas del lado administrador: dar o quitar
// acceso al portal desde la ficha del trabajador y los avisos por correo.
// ═══════════════════════════════════════════════════════════════════════════

let portalDatos = null;        // respuesta de portal_mis_datos
let portalEquipo = [];         // calendario compartido: aprobadas y pendientes del equipo (mes actual + 11)
let portalVistaEquipo = 'lista';   // 'lista' o 'calendario'
let portalCalMes = null;           // {anio, mes} que muestra el calendario

// El calendario del portal va del mes actual a 11 meses más (un año).
function portalRangoCalendario() {
  const h = new Date();
  const desde = vacISO(new Date(h.getFullYear(), h.getMonth(), 1));
  const hasta = vacISO(new Date(h.getFullYear(), h.getMonth() + 12, 0));
  return { desde, hasta };
}

// cerrarTodosLosModales() de index.html cierra las ventanas cuyo id está en
// MODAL_OVERLAY_IDS. Este archivo carga antes que esa lista, así que las del
// portal se anotan recién al abrirse.
function portalRegistrarModal(id) {
  if (typeof MODAL_OVERLAY_IDS !== 'undefined' && !MODAL_OVERLAY_IDS.includes(id)) MODAL_OVERLAY_IDS.push(id);
}

// ─── Adelantos ─────────────────────────────────────────────────────────────
// Cada período guarda desde qué fecha se puede usar (disponible_desde = el
// aniversario de ingreso en que se gana). Usar sus días antes de esa fecha
// es un ADELANTO: se permite, pero debe estar conversado con Sebastián.
// Sin fecha registrada se considera usable.
function periodoUsableDesde(periodoId) {
  const p = vacPeriodos.find(x => x.id === periodoId);
  return (p && p.disponible_desde) || null;
}

// Tramos de una solicitud que son adelanto: [{periodo, dias, desde}].
function adelantoDeSolicitud(sol) {
  if (!sol) return [];
  return vacDistribucion.filter(d => d.solicitud_id === sol.id).map(d => {
    const per = vacPeriodos.find(x => x.id === d.periodo_id);
    return { periodo: per ? per.periodo : '', dias: Number(d.dias), desde: per && per.disponible_desde };
  }).filter(t => t.desde && t.desde > sol.fecha_inicio);
}

// Texto corto para avisos: "3 días del período 26/27 (se puede usar desde el 01-03-2027)".
function textoAdelanto(tramos) {
  return tramos.map(t => `${redondear(t.dias)} día${t.dias === 1 ? '' : 's'} del período ${escapeHtml(t.periodo)} (se puede usar desde el ${fDate(t.desde)})`).join(' y ');
}

async function arrancarPortalTrabajador() {
  document.body.classList.add('modo-portal');
  let cont = document.getElementById('portal-trabajador');
  if (!cont) {
    cont = document.createElement('div');
    cont.id = 'portal-trabajador';
    document.body.appendChild(cont);
  }
  cont.innerHTML = `<div class="portal-cargando">Cargando tus vacaciones…</div>`;
  try {
    await portalRecargar();
    portalRender();
  } catch (e) {
    cont.innerHTML = `
      <div class="portal-wrap">
        ${portalEncabezado('', null, [], true)}
        <div class="portal-aviso err">${escapeHtml(e.message || 'No se pudieron cargar tus datos.')}</div>
      </div>`;
  }
}

// Lee todo de nuevo desde la base. Se llama al entrar y después de cada
// solicitud o anulación: más simple y seguro que mantener copias a mano.
async function portalRecargar() {
  const hoy = vacHoy();
  const [datos, equipo] = await Promise.all([
    rpcVac('portal_mis_datos', {}),
    // Desde el 1° del mes actual (para ver también lo ya tomado este mes)
    // hasta 11 meses más; si la base aún tuviera el límite anterior, 4 meses.
    rpcVac('portal_calendario', { p_desde: portalRangoCalendario().desde, p_hasta: portalRangoCalendario().hasta })
      .catch(() => rpcVac('portal_calendario', { p_desde: hoy, p_hasta: vacSumarDias(hoy, 120) }))
      .catch(() => []),
  ]);
  portalDatos = datos;
  portalEquipo = Array.isArray(equipo) ? equipo : [];
  personal        = [datos.trabajador];
  vacPeriodos     = (datos.periodos || []).map(p => ({ ...p, personal_id: datos.trabajador.id }));
  vacSolicitudes  = datos.solicitudes || [];
  vacDistribucion = datos.distribucion || [];
  feriados        = datos.feriados || {};
  vacPermisos       = datos.permisos || [];
  vacRecuperaciones = datos.recuperaciones || [];
  // Confirmaciones firmadas (confirmaciones-vacaciones.js).
  if (typeof portalCargarConfirmaciones === 'function') await portalCargarConfirmaciones();
  vacVersion++;
}

// Fecha de hoy en palabras ("jueves 26 de noviembre"), para el saludo.
function portalFechaLarga() {
  const d = vacFecha(vacHoy());
  const D = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  const M = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  return `${D[d.getDay()]} ${d.getDate()} de ${M[d.getMonth()]}`;
}

// Cabecera de color: saludo, fecha, botones de cuenta y el número que más
// importa (días que puede usar hoy).
function portalEncabezado(nombre, dispHoy, futuros, sinPeriodos) {
  const primerNombre = (nombre || '').split(' ')[0];
  return `
    <div class="portal-hero">
      <div class="portal-hero-top">
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <div class="portal-hero-logo">B</div>
          <div style="min-width:0">
            <div class="portal-hero-saludo">${primerNombre ? 'Hola, ' + escapeHtml(primerNombre) : 'Mis vacaciones'}</div>
            <div class="portal-hero-fecha">Hoy es ${portalFechaLarga()}</div>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button class="portal-hero-btn" onclick="portalCambiarClave()" title="Cambiar contraseña"><i class="ti ti-key" aria-hidden="true"></i><span>Clave</span></button>
          <button class="portal-hero-btn" onclick="cerrarSesion()" title="Cerrar sesión"><i class="ti ti-logout" aria-hidden="true"></i><span>Salir</span></button>
        </div>
      </div>
      ${dispHoy === null ? '' : `
      <div class="portal-hero-saldo">
        <div class="portal-hero-label">Días que puedes usar hoy</div>
        <div class="portal-hero-num">${sinPeriodos ? '—' : dispHoy}<span>${sinPeriodos ? '' : ` día${dispHoy === 1 ? '' : 's'} hábil${dispHoy === 1 ? '' : 'es'}`}</span></div>
        ${sinPeriodos ? '<div class="portal-hero-chip">Aún no tienes períodos asignados</div>'
          : futuros.map(p => `<div class="portal-hero-chip"><i class="ti ti-calendar-plus" aria-hidden="true"></i> +${p.disponibles} más desde el ${fDate(periodoUsableDesde(p.id))} · período ${escapeHtml(p.periodo)}</div>`).join('')}
      </div>`}
    </div>`;
}

// "Instalar app": la barra de la oficina (donde está ese botón) no se ve en
// el portal, así que aquí va su propia tarjeta. Usa instalarApp() de
// index.html: en Android abre el instalador; en iPhone explica los pasos de
// Safari. Si ya se está usando instalada, no aparece.
function portalTarjetaInstalar() {
  if (typeof appYaInstalada === 'function' && appYaInstalada()) return '';
  return `
    <div class="portal-instalar">
      <div class="portal-instalar-icono"><i class="ti ti-device-mobile-down" aria-hidden="true"></i></div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:600;font-size:14px">Instala la app en tu celular</div>
        <div style="font-size:12.5px;color:var(--text-2);margin-top:2px">Queda como un ícono en tu pantalla y entras a tus vacaciones de un toque.</div>
      </div>
      <button class="portal-instalar-btn" onclick="instalarApp()">Instalar</button>
    </div>`;
}
// Cuando se instala, la tarjeta se va sola.
window.addEventListener('appinstalled', () => { if (portalDatos) portalRender(); });

// Un mensaje claro de "cómo estás hoy": de vacaciones, esperando respuesta,
// con vacaciones aprobadas por delante, o nada programado.
function portalEstadoHoy(vigente, pendientes, proxAprobada) {
  if (vigente) return `<div class="portal-estado ok"><i class="ti ti-beach" aria-hidden="true"></i><div><strong>Estás de vacaciones</strong> hasta el ${fDate(vigente.fecha_fin)}. Vuelves el ${fDate(portalDiaRegreso(vigente.fecha_fin))}. ¡Disfruta!</div></div>`;
  if (pendientes.length) return `<div class="portal-estado warn"><i class="ti ti-hourglass" aria-hidden="true"></i><div><strong>Tienes ${pendientes.length === 1 ? 'una solicitud' : pendientes.length + ' solicitudes'} esperando respuesta</strong> (${pendientes.map(x => rangoLegible(x.fecha_inicio, x.fecha_fin)).join(', ')}). Te avisaremos cuando Jefatura la revise.</div></div>`;
  if (proxAprobada) return `<div class="portal-estado ok"><i class="ti ti-circle-check" aria-hidden="true"></i><div><strong>Tus próximas vacaciones están aprobadas:</strong> ${rangoLegible(proxAprobada.fecha_inicio, proxAprobada.fecha_fin)} (${proxAprobada.dias_habiles} días, en ${diasHasta(proxAprobada.fecha_inicio)} días más).</div></div>`;
  return `<div class="portal-estado"><i class="ti ti-calendar" aria-hidden="true"></i><div>No tienes vacaciones programadas. Cuando quieras, pídelas con el botón de abajo.</div></div>`;
}

// Barra de un período: usados (gris), pendientes (amarillo) y disponibles (verde).
// Días usados antes de la app: se cargaron como ajuste negativo (sin fechas). Para el
// trabajador son días usados como cualquier otro, así que la barra los suma a "usados"
// y "Te corresponden" muestra el período completo (base + progresivos). No cambia el saldo.
function portalDiasAntesApp(p) { return Math.max(0, -(Number(p.ajuste) || 0)); }

function portalBarraPeriodo(p) {
  const antes = portalDiasAntesApp(p);
  const usados = redondear(p.utilizados + antes);
  const total = Math.max(p.totales + antes, usados + p.pendientes + Math.max(p.disponibles, 0), 0.0001);
  const pct = n => Math.max(0, Math.min(100, (n / total) * 100)).toFixed(1);
  return `<div class="portal-barra" role="img" aria-label="${usados} usados, ${p.pendientes} pendientes, ${p.disponibles} disponibles">
      <span class="usado" style="width:${pct(usados)}%"></span><span class="pend" style="width:${pct(p.pendientes)}%"></span><span class="libre" style="width:${pct(Math.max(p.disponibles, 0))}%"></span>
    </div>
    <div class="portal-barra-leyenda"><span><i class="usado"></i>${usados} usado${usados === 1 ? '' : 's'}</span><span><i class="pend"></i>${p.pendientes} pendiente${p.pendientes === 1 ? '' : 's'}</span><span><i class="libre"></i>${p.disponibles} disponible${p.disponibles === 1 ? '' : 's'}</span></div>`;
}

function portalRender() {
  const cont = document.getElementById('portal-trabajador');
  if (!cont || !portalDatos) return;
  const t = portalDatos.trabajador;
  const s = saldoDeTrabajador(t.id);
  const vigente = vacacionesVigentes(t.id);
  const solicitudes = solicitudesDe(t.id);
  const hoy = vacHoy();
  const usableHoy = p => { const d = periodoUsableDesde(p.id); return !d || d <= hoy; };
  const dispHoy = redondear(s.periodos.filter(usableHoy).reduce((n, p) => n + p.disponibles, 0));
  const futuros = s.periodos.filter(p => !usableHoy(p) && p.disponibles > 0);
  const pendientes = solicitudes.filter(x => x.estado === 'pendiente');
  const proxAprobada = solicitudes.filter(x => x.estado === 'aprobado' && x.fecha_inicio > hoy)
    .sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))[0] || null;
  // Próximos 6 meses: aprobadas y pendientes (las pendientes van marcadas,
  // para que nadie las tome como fijas).
  const limiteEquipo = vacSumarDias(hoy, 183);
  const equipoVisible = portalEquipo.filter(e => e.fecha_fin >= hoy && e.fecha_inicio <= limiteEquipo);
  const resumenSolicitudes = !solicitudes.length ? 'ninguna todavía'
    : pendientes.length ? `<span class="portal-chip warn">${pendientes.length} pendiente${pendientes.length === 1 ? '' : 's'}</span>`
    : `${solicitudes.length} en total`;

  // Antes del primer aniversario la ley todavía no da derecho a vacaciones:
  // lo que pida es un adelanto que debe estar conversado con Sebastián.
  const aniversario = t.fecha_ingreso ? String(Number(t.fecha_ingreso.slice(0, 4)) + 1) + t.fecha_ingreso.slice(4, 10) : null;
  const antesDelAnio = aniversario && aniversario > hoy;

  cont.innerHTML = `
    <div class="portal-wrap">
      ${portalEncabezado(t.nombre, dispHoy, futuros, !s.periodos.length)}

      <div class="portal-cuerpo">
        ${portalEstadoHoy(vigente, pendientes, proxAprobada)}
        ${antesDelAnio ? `<div class="portal-estado warn"><i class="ti ti-info-circle" aria-hidden="true"></i><div>Tu derecho legal a vacaciones comienza el <strong>${fDate(aniversario)}</strong>, al cumplir un año. Antes de esa fecha, lo que pidas es un adelanto que debe estar conversado con Jefatura.</div></div>` : ''}

        <div class="portal-cta">
          <div class="portal-cta-titulo">¿Quieres tomarte unos días?</div>
          <ol class="portal-pasos">
            <li><span>1</span>Elige desde y hasta cuándo</li>
            <li><span>2</span>Revisa cuántos días se descuentan</li>
            <li><span>3</span>Envía y espera la respuesta</li>
          </ol>
          <button class="portal-btn-principal" onclick="portalAbrirSolicitud()" ${s.disponibles > 0 ? '' : 'disabled'}>
            <i class="ti ti-calendar-plus" aria-hidden="true"></i> Pedir vacaciones
          </button>
          ${s.disponibles > 0 ? '' : '<div class="portal-cta-nota">Por ahora no tienes días disponibles para pedir.</div>'}
        </div>

        ${portalTarjetaInstalar()}

        ${portalDesplegable('solicitudes', '<i class="ti ti-list-check" aria-hidden="true"></i> Mis solicitudes', resumenSolicitudes,
          solicitudes.length ? solicitudes.map(portalTarjetaSolicitud).join('') : '<div class="portal-vacio">Todavía no has pedido vacaciones desde aquí.</div>')}

        ${portalDesplegable('periodos', '<i class="ti ti-chart-bar" aria-hidden="true"></i> Mis días por período', s.periodos.length ? `${dispHoy} para usar hoy` : '',
          (s.periodos.length ? s.periodos.map(p => portalDesplegable('periodo-' + p.id,
            `Período ${escapeHtml(p.periodo)}`,
            `<strong>${p.disponibles}</strong> disponible${p.disponibles === 1 ? '' : 's'} · <span style="color:${usableHoy(p) ? 'var(--green)' : 'var(--amber)'}">${usableHoy(p) ? 'ya lo puedes usar' : 'desde el ' + fDate(periodoUsableDesde(p.id))}</span>`,
            `${portalBarraPeriodo(p)}
             <div style="font-size:12px;color:var(--text-2);margin-top:8px">Te corresponden <strong>${redondear(p.totales + portalDiasAntesApp(p))}</strong> días${p.progresivos ? `, incluido${p.progresivos === 1 ? '' : 's'} ${p.progresivos} día${p.progresivos === 1 ? '' : 's'} progresivo${p.progresivos === 1 ? '' : 's'}` : ''}.</div>
             ${p.observacion ? `<div style="font-size:11.5px;color:var(--text-3);margin-top:4px">${escapeHtml(p.observacion)}</div>` : ''}
             ${!usableHoy(p) && typeof portalHtmlGanado === 'function' ? portalHtmlGanado(p.id) : ''}`,
            'portal-desp-interno')).join('') : '<div class="portal-vacio">Aún no tienes períodos asignados.</div>')
          + '<div class="portal-nota">Los días se descuentan primero del período más antiguo. Usar días de un período antes de su fecha es un <strong>adelanto</strong> y debe estar conversado con Jefatura.</div>')}

        ${portalDesplegable('equipo', '<i class="ti ti-users" aria-hidden="true"></i> Vacaciones del equipo', equipoVisible.length ? `${equipoVisible.length} en los próximos 6 meses` : 'nadie en los próximos meses', `
          <div style="display:flex;justify-content:center;margin-bottom:10px">
            <div class="scope-toggle" role="group" aria-label="Cómo ver las vacaciones del equipo">
              <button class="${portalVistaEquipo === 'lista' ? 'active' : ''}" onclick="portalVistaEquipo='lista';portalRender()">Lista (6 meses)</button>
              <button class="${portalVistaEquipo === 'calendario' ? 'active' : ''}" onclick="portalVistaEquipo='calendario';portalRender()">Calendario (1 año)</button>
            </div>
          </div>
          ${portalVistaEquipo === 'calendario' ? portalHtmlCalendario() : equipoVisible.length ? `<div class="portal-tarjeta" style="padding:4px 14px">
            ${equipoVisible.map(e => `
              <div class="portal-fila-equipo">
                <div style="min-width:0">
                  <div style="font-weight:${e.propia ? 600 : 500}">${escapeHtml(e.nombre)}${e.propia ? ' <span style="color:var(--text-3);font-weight:400">(tú)</span>' : ''}</div>
                  ${e.estado === 'pendiente' ? '<span class="portal-chip warn" style="margin-top:3px">Pendiente de aprobación</span>' : ''}
                  ${e.estado === 'ausente' ? '<span class="portal-chip aus" style="margin-top:3px">Ausente</span>' : ''}
                </div>
                <div style="color:var(--text-2);white-space:nowrap">${rangoLegible(e.fecha_inicio, e.fecha_fin)}</div>
              </div>`).join('')}
          </div>` : '<div class="portal-vacio">Nadie del equipo tiene vacaciones en los próximos 6 meses.</div>'}
          <div class="portal-nota">Dos personas no pueden salir a la vez, y mientras alguien está <strong>ausente</strong> (licencia u otra ausencia) no se aprueban vacaciones: elige fechas libres y convérsalas antes con tu equipo. Las marcadas "Pendiente de aprobación" todavía no están confirmadas.</div>`)}

        ${portalSeccionHoras()}

        ${typeof portalSeccionConfirmaciones === 'function' ? portalSeccionConfirmaciones() : ''}

        ${portalDesplegable('datos', '<i class="ti ti-shield-lock" aria-hidden="true"></i> Tus datos', '', `
          <div class="portal-faq">
            <div><strong>¿Qué datos tuyos guarda la app?</strong>Tu nombre, RUT, cargo, fecha de ingreso, correo y teléfono; tus períodos y solicitudes de vacaciones; tus permisos por horas y horas recuperadas; y las fechas de licencias o ausencias (solo fechas y tipo, nunca el diagnóstico).</div>
            <div><strong>¿Para qué?</strong>Solo para administrar tus vacaciones, permisos y licencias como exige el Código del Trabajo, y para la liquidación de remuneraciones cuando corresponde. No se usan para nada más ni se venden o comparten con terceros ajenos a esa gestión.</div>
            <div><strong>¿Quién los ve?</strong>La jefatura (Director Técnico) y quien administre el personal en la farmacia. Tus compañeros solo ven tu nombre y las fechas en que sales de vacaciones; si estás con licencia, solo ven "Ausente", sin el motivo. Nadie más ve tus días disponibles.</div>
            <div><strong>¿Cuánto tiempo se guardan?</strong>Mientras trabajes en la farmacia y 5 años después, porque la ley obliga a conservar estos registros. Cada cambio queda anotado con fecha y quién lo hizo.</div>
            <div><strong>¿Algo está mal o quieres una copia?</strong>Puedes pedirle a Jefatura que corrija un dato equivocado o que te entregue una copia de tu información.</div>
          </div>`)}

        ${portalDesplegable('ayuda', '<i class="ti ti-help-circle" aria-hidden="true"></i> ¿Cómo funciona?', '', `
          <div class="portal-faq">
            <div><strong>¿Qué son los días hábiles?</strong>De lunes a viernes, sin contar feriados. Los fines de semana y feriados que caen dentro de tus vacaciones no se descuentan.</div>
            <div><strong>¿Cuándo sé si me aprobaron?</strong>Tu solicitud queda <em>Pendiente</em> hasta que Jefatura la revise. Verás la respuesta en "Mis solicitudes" (y te llegará un correo).</div>
            <div><strong>¿Me puedo arrepentir?</strong>Sí: mientras esté pendiente, ábrela en "Mis solicitudes" y toca <em>Anular solicitud</em>. Si ya está aprobada, habla con Jefatura.</div>
            <div><strong>¿Puedo salir el mismo día que un compañero?</strong>No. Dos personas no salen de vacaciones a la vez, porque el resto del equipo queda con más trabajo. Tampoco se aprueban vacaciones mientras alguien está con licencia u otra ausencia. Por eso el portal no deja enviar esas fechas.</div>
            <div><strong>¿Y los permisos por horas o medios días?</strong>Pídelos en "Mis permisos por horas". Al pedirlo eliges si esas horas las <em>recuperarás</em> otro día o se <em>descontarán de tu sueldo</em>; no se descuentan de tus vacaciones. Si las recuperas, avisa en esa misma sección qué día las recuperas y cuántas horas; Jefatura lo confirma y tu saldo baja.</div>
            <div><strong>¿Qué es un adelanto?</strong>Usar días de tu próximo período antes de la fecha en que lo ganas. Se puede, pero solo si ya lo conversaste con Jefatura.</div>
            <div><strong>¿Algo no cuadra?</strong>Si tus días no coinciden con lo que esperabas, habla con Jefatura para revisarlo.</div>
          </div>`)}
      </div>
    </div>`;
}

// ─── Secciones desplegables ────────────────────────────────────────────────
// Cada sección (y cada período) se abre y se cierra al tocar su título. Se
// recuerda qué dejó abierto el trabajador en ese celular (si el navegador no
// deja guardar, simplemente parten cerradas). Se anota al tocar el título y
// no con el evento "toggle", que también salta al volver a dibujar.
let portalAbiertos = (() => { try { return JSON.parse(localStorage.getItem('bulfor_portal_abiertos') || '{}'); } catch (_) { return {}; } })();
function portalToggle(clave, abierto) {
  portalAbiertos[clave] = abierto;
  try { localStorage.setItem('bulfor_portal_abiertos', JSON.stringify(portalAbiertos)); } catch (_) {}
}
function portalDesplegable(clave, titulo, resumen, cuerpo, clase = '') {
  return `
    <details class="portal-desp ${clase}" ${portalAbiertos[clave] ? 'open' : ''}>
      <summary onclick="portalToggle('${clave}', !this.parentElement.open)">
        <span class="portal-desp-titulo">${titulo}</span>
        ${resumen ? `<span class="portal-desp-resumen">${resumen}</span>` : ''}
        <i class="ti ti-chevron-down portal-desp-flecha" aria-hidden="true"></i>
      </summary>
      <div class="portal-desp-cuerpo">${cuerpo}</div>
    </details>`;
}

// ─── Calendario del equipo ─────────────────────────────────────────────────
// Misma grilla que el calendario de la oficina (clases vac-cal-*): lunes a
// domingo, feriados en ámbar, cada persona como una etiqueta con su primer
// nombre. Las pendientes van en ámbar y las propias destacadas.
function portalCambiarMes(delta) {
  const h = new Date();
  const base = h.getFullYear() * 12 + h.getMonth();
  let n = portalCalMes.anio * 12 + portalCalMes.mes + delta;
  n = Math.max(base, Math.min(base + 11, n));
  portalCalMes = { anio: Math.floor(n / 12), mes: n % 12 };
  portalRender();
}

function portalHtmlCalendario() {
  const h = new Date();
  if (!portalCalMes) portalCalMes = { anio: h.getFullYear(), mes: h.getMonth() };
  const { anio, mes } = portalCalMes;
  const base = h.getFullYear() * 12 + h.getMonth(), actual = anio * 12 + mes;
  const primero = new Date(anio, mes, 1), ultimo = new Date(anio, mes + 1, 0);
  const offset = (primero.getDay() + 6) % 7;            // la semana parte el lunes
  const inicio = vacSumarDias(vacISO(primero), -offset);
  const celdas = Math.ceil((offset + ultimo.getDate()) / 7) * 7;
  const hoy = vacHoy();
  const primerNombre = n => escapeHtml(String(n || '').split(' ')[0]);

  let grilla = '';
  for (let i = 0; i < celdas; i++) {
    const iso = vacSumarDias(inicio, i);
    const d = vacFecha(iso);
    const fuera = d.getMonth() !== mes;
    const clases = ['vac-cal-dia'];
    if (fuera) clases.push('fuera');
    else if (esFeriado(iso)) clases.push('feriado');
    else if (esFinDeSemana(iso)) clases.push('finde');
    if (iso === hoy) clases.push('hoy');
    const delDia = fuera ? [] : portalEquipo.filter(e => e.fecha_inicio <= iso && e.fecha_fin >= iso);
    grilla += `<div class="${clases.join(' ')}">
      <div class="vac-cal-num">${d.getDate()}</div>
      ${!fuera && esFeriado(iso) ? `<div class="vac-cal-feriado">${escapeHtml(feriados[iso])}</div>` : ''}
      ${delDia.map(e => `<span class="vac-cal-chip${e.estado === 'pendiente' ? ' pend' : ''}${e.estado === 'ausente' ? ' aus' : ''}${e.propia ? ' propia' : ''}" title="${escapeHtml(e.nombre)} — ${rangoLegible(e.fecha_inicio, e.fecha_fin)}${e.estado === 'pendiente' ? ' (pendiente de aprobación)' : e.estado === 'ausente' ? ' (ausente)' : ''}">${e.propia ? 'Tú' : primerNombre(e.nombre)}</span>`).join('')}
    </div>`;
  }

  // Debajo, el detalle del mes en texto: en el celular la grilla es chica.
  const delMes = portalEquipo.filter(e => e.fecha_inicio <= vacISO(ultimo) && e.fecha_fin >= vacISO(primero));
  return `
    <div class="portal-cal-nav">
      <button class="fpp-period-btn" onclick="portalCambiarMes(-1)" ${actual <= base ? 'disabled' : ''} title="Mes anterior">‹</button>
      <div style="font-size:15px;font-weight:600;min-width:150px;text-align:center">${MESES_NOMBRE[mes]} ${anio}</div>
      <button class="fpp-period-btn" onclick="portalCambiarMes(1)" ${actual >= base + 11 ? 'disabled' : ''} title="Mes siguiente">›</button>
    </div>
    <div class="portal-cal-leyenda">
      <span><span class="vac-leyenda ok"></span>Aprobadas</span>
      <span><span class="vac-leyenda pend"></span>Pendientes de aprobación</span>
      <span><span class="vac-leyenda fer"></span>Feriado</span>
      <span><span class="vac-leyenda aus"></span>Ausente</span>
    </div>
    <div class="vac-cal-wrap">
      <div class="vac-cal-head">${['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(x => `<div>${x}</div>`).join('')}</div>
      <div class="vac-cal-grid">${grilla}</div>
    </div>
    <div class="portal-tarjeta" style="padding:4px 14px;margin-top:10px">
      ${delMes.length ? delMes.map(e => `
        <div class="portal-fila-equipo">
          <div style="min-width:0">
            <div style="font-weight:${e.propia ? 600 : 500}">${escapeHtml(e.nombre)}${e.propia ? ' <span style="color:var(--text-3);font-weight:400">(tú)</span>' : ''}</div>
            ${e.estado === 'pendiente' ? '<span class="badge-estado warn" style="font-size:11px;padding:1px 8px;margin-top:3px;display:inline-flex">Pendiente de aprobación</span>' : ''}
            ${e.estado === 'ausente' ? '<span class="portal-chip aus" style="margin-top:3px">Ausente</span>' : ''}
          </div>
          <div style="color:var(--text-2);white-space:nowrap">${rangoLegible(e.fecha_inicio, e.fecha_fin)}${e.fecha_fin < hoy && e.estado !== 'ausente' ? ' <span style="color:var(--text-3)">(ya tomadas)</span>' : ''}</div>
        </div>`).join('') : `<div class="portal-vacio">Nadie del equipo tiene vacaciones en ${MESES_NOMBRE[mes].toLowerCase()}.</div>`}
    </div>`;
}

// Día en que vuelve: el primer día hábil después del último día de vacaciones.
function portalDiaRegreso(fin) {
  let d = vacSumarDias(fin, 1), tope = 0;
  while (!esDiaHabil(d) && tope++ < 30) d = vacSumarDias(d, 1);
  return d;
}

function portalTarjetaSolicitud(sol) {
  const estado = estadoVisualSolicitud(sol);
  const respuesta = sol.respuesta && !/portal/i.test(sol.respuesta) ? sol.respuesta : '';
  // Al rechazar, la oficina también pega el motivo al final del comentario
  // ("comentario · motivo"): aquí se quita para no mostrarlo dos veces.
  let obs = sol.observaciones || '';
  if (respuesta) { if (obs === respuesta) obs = ''; else if (obs.endsWith(' · ' + respuesta)) obs = obs.slice(0, -(' · ' + respuesta).length); }
  // Pasos: Enviada → En revisión → Respuesta. Solo para las pedidas en el portal.
  const paso = sol.estado === 'pendiente' ? 2 : 3;
  const final = sol.estado === 'rechazado' ? 'Rechazada' : sol.estado === 'cancelado' ? 'Anulada' : 'Aprobada';
  const pasos = sol.origen === 'portal' ? `
    <div class="portal-pasos-estado ${sol.estado}">
      <span class="hecho">Enviada</span>
      <span class="${paso >= 2 ? (paso === 2 ? 'actual' : 'hecho') : ''}">En revisión</span>
      <span class="${paso === 3 ? 'hecho final' : ''}">${paso === 3 ? final : 'Respuesta'}</span>
    </div>` : '';
  return `
    <div class="portal-tarjeta portal-sol ${sol.estado}">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
        <div style="min-width:0">
          <div style="font-weight:600">${rangoLegible(sol.fecha_inicio, sol.fecha_fin)} de ${vacFecha(sol.fecha_inicio).getFullYear()}</div>
          <div style="font-size:12.5px;color:var(--text-2);margin-top:2px">${sol.dias_habiles} día${Number(sol.dias_habiles) === 1 ? '' : 's'} hábil${Number(sol.dias_habiles) === 1 ? '' : 'es'} · ${sol.origen === 'portal' ? 'pedida por ti' : 'registrada por la oficina'}</div>
        </div>
        ${badgeVac(estado)}
      </div>
      ${pasos}
      ${(() => { const a = adelantoDeSolicitud(sol); return a.length && sol.estado !== 'cancelado' && sol.estado !== 'rechazado' ? `<div style="font-size:12px;color:var(--amber);margin-top:8px"><strong>Adelanto:</strong> ${textoAdelanto(a)}.</div>` : ''; })()}
      ${obs ? `<div style="font-size:12.5px;color:var(--text-2);margin-top:8px">Tu comentario: ${escapeHtml(obs)}</div>` : ''}
      ${respuesta && (sol.estado === 'rechazado' || sol.estado === 'aprobado') ? `<div class="portal-respuesta"><strong>Respuesta de Jefatura:</strong> ${escapeHtml(respuesta)}</div>` : ''}
      ${sol.estado === 'pendiente' ? `<div style="margin-top:10px"><button class="page-btn" style="padding:6px 12px;font-size:12.5px" onclick="portalAnular(${sol.id}, this)">Anular solicitud</button></div>` : ''}
    </div>`;
}

// ─── Solicitar ─────────────────────────────────────────────────────────────
function portalAbrirSolicitud() {
  cerrarTodosLosModales();
  const hoy = vacHoy();
  const modal = document.createElement('div');
  portalRegistrarModal('portal-solicitud-overlay');
  modal.id = 'portal-solicitud-overlay';
  modal.className = 'modal-overlay';
  modal.onclick = e => { if (e.target === modal) cerrarTodosLosModales(); };
  modal.innerHTML = `
    <div class="modal-shell modal-sm" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div style="flex:1"><div style="font-size:16px;font-weight:600">Pedir vacaciones</div><div style="font-size:12px;color:var(--text-2);margin-top:2px">Elige las fechas: te mostramos el cálculo antes de enviar.</div></div>
        <button onclick="cerrarTodosLosModales()" class="modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="modal-body">
        <div class="portal-paso-titulo"><span>1</span>¿Desde y hasta cuándo?</div>
        <div class="portal-fechas">
          <label>Primer día de vacaciones<input type="date" id="ps-desde" min="${hoy}" oninput="portalRecalcular()"></label>
          <label>Último día de vacaciones<input type="date" id="ps-hasta" min="${hoy}" oninput="portalRecalcular()"></label>
        </div>
        <div class="portal-paso-titulo"><span>2</span>Revisa el cálculo</div>
        <div id="ps-calculo" class="portal-calculo">Elige las fechas y aquí verás cuántos días hábiles se descuentan.</div>
        <div class="portal-paso-titulo"><span>3</span>Agrega un comentario (si quieres) y envía</div>
        <label style="display:block;font-size:12.5px;color:var(--text-2)">Comentario para Jefatura (opcional)
          <textarea id="ps-obs" rows="2" maxlength="500" placeholder="Ej.: viaje familiar, trámite…" style="width:100%;margin-top:4px;padding:8px 10px;resize:vertical"></textarea>
        </label>
        <div id="ps-error" class="portal-aviso err" style="display:none;margin-top:10px"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
          <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cancelar</button>
          <button class="page-btn" id="ps-enviar" disabled style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="portalEnviarSolicitud(this)">Enviar solicitud</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

// Mismo cálculo que hace la base al guardar (días hábiles sin fines de semana
// ni feriados); aquí solo sirve para mostrárselo antes de enviar.
function portalRecalcular() {
  const desde = document.getElementById('ps-desde').value;
  const hastaEl = document.getElementById('ps-hasta');
  if (desde && (!hastaEl.value || hastaEl.value < desde)) hastaEl.value = desde;
  hastaEl.min = desde || vacHoy();
  const hasta = hastaEl.value;
  const out = document.getElementById('ps-calculo');
  const btn = document.getElementById('ps-enviar');
  btn.disabled = true;
  if (!desde || !hasta) { out.textContent = 'Elige las fechas y aquí verás cuántos días hábiles se descuentan.'; return; }

  const t = portalDatos.trabajador;
  const dias = diasHabilesEntre(desde, hasta);
  const corridos = vacDiasCorridos(desde, hasta);
  const noHab = detalleNoHabiles(desde, hasta);
  const saldo = saldoDeTrabajador(t.id);
  const cruce = vacSolicitudes.find(x => (x.estado === 'aprobado' || x.estado === 'pendiente')
    && x.fecha_inicio <= hasta && x.fecha_fin >= desde);
  const cruzan = portalEquipo.filter(e => !e.propia && e.fecha_inicio <= hasta && e.fecha_fin >= desde);
  const equipo = cruzan.filter(e => e.estado !== 'ausente');
  const ausentes = cruzan.filter(e => e.estado === 'ausente');

  const motivos = [];
  if (noHab.findes.length) motivos.push(`${noHab.findes.length} día${noHab.findes.length === 1 ? '' : 's'} de fin de semana`);
  if (noHab.feriados.length) motivos.push(`${noHab.feriados.length} feriado${noHab.feriados.length === 1 ? '' : 's'} (${noHab.feriados.map(f => escapeHtml(f.nombre)).join(', ')})`);

  let html = `<div style="font-size:22px;font-weight:700;color:var(--text)">${dias} día${dias === 1 ? '' : 's'} hábil${dias === 1 ? '' : 'es'}</div>
    <div style="font-size:12.5px;color:var(--text-2);margin-top:2px">${corridos} día${corridos === 1 ? '' : 's'} corrido${corridos === 1 ? '' : 's'}${motivos.length ? '; no se descuentan ' + motivos.join(' ni ') : ''}. Vuelves el ${fDate(portalDiaRegreso(hasta))}.</div>`;
  let ok = true;
  if (dias === 0) { html += `<div class="portal-aviso warn" style="margin-top:8px">Esas fechas no tienen días hábiles.</div>`; ok = false; }
  else if (dias > saldo.disponibles) { html += `<div class="portal-aviso err" style="margin-top:8px">Tienes ${saldo.disponibles} días disponibles: no te alcanza.</div>`; ok = false; }
  else {
    html += `<div style="font-size:12.5px;margin-top:6px">Te quedarían <strong>${redondear(saldo.disponibles - dias)}</strong> días en total.</div>`;
    // Misma regla que la base: se gasta primero el período más antiguo; lo
    // que salga de un período que aún no se puede usar en esa fecha es adelanto.
    const tramosSug = sugerirDistribucion(t.id, dias).tramos;
    const adel = tramosSug
      .map(tr => ({ periodo: tr.periodo, dias: tr.dias, desde: periodoUsableDesde(tr.periodo_id) }))
      .filter(tr => tr.desde && tr.desde > desde);
    if (adel.length) html += `<div class="portal-aviso warn" style="margin-top:8px"><strong>Estás adelantando vacaciones:</strong> ${textoAdelanto(adel)}. Envíala solo si ya lo conversaste con Jefatura; la solicitud le llegará marcada como adelanto.</div>`;
    // Cuánto habrá ganado de ese período para entonces (vacaciones-ganadas.js). Solo avisa.
    if (adel.length && typeof portalAvisoGanado === 'function') html += portalAvisoGanado(tramosSug.filter(tr => { const d = periodoUsableDesde(tr.periodo_id); return d && d > desde; }), desde);
  }
  if (cruce) { html += `<div class="portal-aviso err" style="margin-top:8px">Ya tienes vacaciones ${cruce.estado === 'pendiente' ? 'pedidas' : 'aprobadas'} que se cruzan con esas fechas (${rangoLegible(cruce.fecha_inicio, cruce.fecha_fin)}).</div>`; ok = false; }
  // Regla del POS-AD-28: dos personas no salen a la vez, y no se aprueban
  // vacaciones mientras alguien está ausente. No deja enviar (la base
  // también lo revisa en portal_solicitar).
  if (equipo.length) { html += `<div class="portal-aviso err" style="margin-top:8px"><strong>Esas fechas chocan con las vacaciones de otra persona.</strong>
    ${equipo.map(e => `<div style="margin-top:4px">• ${escapeHtml(e.nombre)}: ${rangoLegible(e.fecha_inicio, e.fecha_fin)} (${e.estado === 'pendiente' ? 'pedidas antes, por aprobar' : 'aprobadas'})</div>`).join('')}
    <div style="margin-top:6px">Dos personas no pueden salir a la vez. Conversa con tu equipo y elige otras fechas.</div></div>`; ok = false; }
  if (ausentes.length) { html += `<div class="portal-aviso err" style="margin-top:8px"><strong>En esas fechas hay un compañero ausente.</strong>
    ${ausentes.map(e => `<div style="margin-top:4px">• ${escapeHtml(e.nombre)}: ${rangoLegible(e.fecha_inicio, e.fecha_fin)}</div>`).join('')}
    <div style="margin-top:6px">Mientras alguien está con licencia u otra ausencia no se aprueban vacaciones. Elige otras fechas.</div></div>`; ok = false; }
  out.innerHTML = html;
  btn.disabled = !ok;
}

async function portalEnviarSolicitud(btn) {
  const err = document.getElementById('ps-error');
  err.style.display = 'none';
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    const id = await rpcVac('portal_solicitar', {
      p_inicio: document.getElementById('ps-desde').value,
      p_fin: document.getElementById('ps-hasta').value,
      p_obs: document.getElementById('ps-obs').value.trim() || null,
    });
    avisarVacacionesPorCorreo('nueva', id);
    await portalRecargar();
    cerrarTodosLosModales();
    portalRender();
    toast('Solicitud enviada. Te avisaremos cuando sea revisada.');
  } catch (e) {
    err.textContent = e.message;
    err.style.display = 'block';
    btn.disabled = false; btn.textContent = original;
  }
}

async function portalAnular(id, btn) {
  const sol = vacSolicitudes.find(x => x.id === id);
  if (!sol) return;
  const ok = await confirmModal(`¿Anular tu solicitud del ${rangoLegible(sol.fecha_inicio, sol.fecha_fin)}?\n\nLos ${sol.dias_habiles} días vuelven a quedar disponibles.`,
    { textoOk: 'Anular solicitud', textoCancelar: 'Volver' });
  if (!ok) return;
  btn.disabled = true; btn.textContent = 'Anulando…';
  try {
    await rpcVac('portal_anular', { p_id: id });
    await portalRecargar();
    portalRender();
    toast('Solicitud anulada');
  } catch (e) {
    toast(e.message, 'err');
    btn.disabled = false; btn.textContent = 'Anular solicitud';
  }
}

// ─── Cambiar contraseña (la cuenta del propio trabajador) ──────────────────
function portalCambiarClave() {
  cerrarTodosLosModales();
  const modal = document.createElement('div');
  portalRegistrarModal('portal-clave-overlay');
  modal.id = 'portal-clave-overlay';
  modal.className = 'modal-overlay';
  modal.onclick = e => { if (e.target === modal) cerrarTodosLosModales(); };
  modal.innerHTML = `
    <div class="modal-shell modal-sm" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div style="flex:1;font-size:16px;font-weight:600">Cambiar contraseña</div>
        <button onclick="cerrarTodosLosModales()" class="modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="modal-body">
        <label style="display:block;font-size:12.5px;color:var(--text-2)">Nueva contraseña (mínimo 8 caracteres)
          <input type="password" id="pc-1" autocomplete="new-password" style="width:100%;margin-top:4px;padding:8px 10px"></label>
        <label style="display:block;font-size:12.5px;color:var(--text-2);margin-top:10px">Repítela
          <input type="password" id="pc-2" autocomplete="new-password" style="width:100%;margin-top:4px;padding:8px 10px"></label>
        <div id="pc-error" class="portal-aviso err" style="display:none;margin-top:10px"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
          <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cancelar</button>
          <button class="page-btn" style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="portalGuardarClave(this)">Guardar</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
  document.getElementById('pc-1').focus();
}

async function portalGuardarClave(btn) {
  const a = document.getElementById('pc-1').value, b = document.getElementById('pc-2').value;
  const err = document.getElementById('pc-error');
  const mostrar = m => { err.textContent = m; err.style.display = 'block'; };
  if (a.length < 8) return mostrar('La contraseña debe tener al menos 8 caracteres.');
  if (a !== b) return mostrar('Las dos contraseñas no coinciden.');
  btn.disabled = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${sesionActual.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: a }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(/same/i.test(j.msg || j.error_description || '') ? 'Esa es tu contraseña actual: elige una distinta.' : (j.msg || j.error_description || 'No se pudo cambiar la contraseña.'));
    }
    cerrarTodosLosModales();
    toast('Contraseña actualizada');
  } catch (e) { mostrar(e.message); btn.disabled = false; }
}

// ═══════════════════════════════════════════════════════════════════════════
// LADO ADMINISTRADOR
// ═══════════════════════════════════════════════════════════════════════════

// Avisos por correo (api/notificar-vacaciones.js en Vercel). La función lee
// los datos desde la base con la sesión de quien llama, así que no se le
// puede pedir que mande correos inventados. Si falla, no interrumpe nada:
// la solicitud ya quedó guardada.
function avisarVacacionesPorCorreo(tipo, solicitudId) {
  if (!solicitudId || !sesionActual?.access_token) return;
  fetch('/api/notificar-vacaciones', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sesionActual.access_token}` },
    body: JSON.stringify({ tipo, solicitud_id: solicitudId }),
  }).catch(() => {});
}

// Bloque "Acceso al portal" de la ficha de vacaciones del trabajador.
function portalBloqueAcceso(p) {
  if (!esAdminPerfil()) return '';
  const tiene = !!p.user_id;
  return `
    <div class="portal-acceso">
      <div style="min-width:0">
        <div style="font-size:13px;font-weight:600"><i class="ti ti-device-mobile" aria-hidden="true"></i> Portal del trabajador</div>
        <div style="font-size:12px;color:var(--text-2);margin-top:2px">${tiene
          ? `Tiene acceso con <strong>${escapeHtml(p.email || 'su correo')}</strong>: puede ver su saldo y pedir vacaciones desde el celular.`
          : (p.email ? 'Sin acceso. Al darlo, podrá ver su saldo y pedir vacaciones desde el celular.' : 'Sin acceso. Primero agrega su correo en la ficha (Editar).')}</div>
      </div>
      ${tiene
        ? `<button class="page-btn" style="padding:7px 12px;white-space:nowrap" onclick="portalQuitarAcceso(${p.id}, this)">Quitar acceso</button>`
        : `<button class="page-btn" style="padding:7px 12px;white-space:nowrap;background:var(--accent);color:#fff;border-color:var(--accent)" ${p.email ? '' : 'disabled'} onclick="portalDarAcceso(${p.id}, this)">Dar acceso</button>`}
    </div>`;
}

async function llamarAdminUsuarios(cuerpo) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-usuarios`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sesionActual.access_token}`, apikey: SUPABASE_KEY },
    body: JSON.stringify(cuerpo),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error(j.error || 'No se pudo completar la acción.');
  return j;
}

function claveSugerida() {
  const letras = 'abcdefghjkmnpqrstuvwxyz', nums = '23456789';
  const r = (s, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => s[x % s.length]).join('');
  return 'Bulfor-' + r(letras, 4) + r(nums, 4);
}

async function portalDarAcceso(personalId, btn) {
  const p = personal.find(x => x.id === personalId);
  if (!p || !p.email) return;
  const clave = await promptModal(
    `Dar acceso al portal a ${p.nombre}.\n\nEntrará con su correo (${p.email}) y esta contraseña inicial. Anótala y entrégasela; después la puede cambiar desde el portal.`,
    claveSugerida());
  if (clave === null) return;
  if (clave.length < 8) { toast('La contraseña debe tener al menos 8 caracteres.', 'err'); return; }
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Creando…';
  try {
    const j = await llamarAdminUsuarios({ accion: 'crear_trabajador', personal_id: personalId, email: p.email, nombre: p.nombre, password: clave });
    p.user_id = j.user_id;
    toast(`Acceso creado para ${p.nombre}`);
    abrirPerfilVacaciones(personalId);
  } catch (e) {
    toast(e.message, 'err');
    btn.disabled = false; btn.textContent = original;
  }
}

async function portalQuitarAcceso(personalId, btn) {
  const p = personal.find(x => x.id === personalId);
  if (!p) return;
  const ok = await confirmModal(`¿Quitar el acceso al portal a ${p.nombre}?\n\nSu cuenta queda desactivada y no podrá entrar. Sus vacaciones y su historial no se borran. Puedes volver a darle acceso cuando quieras.`,
    { textoOk: 'Quitar acceso' });
  if (!ok) return;
  btn.disabled = true; btn.textContent = 'Quitando…';
  try {
    await llamarAdminUsuarios({ accion: 'quitar_trabajador', personal_id: personalId });
    p.user_id = null;
    toast('Acceso quitado');
    abrirPerfilVacaciones(personalId);
  } catch (e) {
    toast(e.message, 'err');
    btn.disabled = false; btn.textContent = 'Quitar acceso';
  }
}


// ─── Mis permisos por horas ────────────────────────────────────────────────
// El trabajador pide permisos por horas o medio día eligiendo si las horas
// se RECUPERARÁN o se DESCONTARÁN de su remuneración (nunca de las
// vacaciones), e informa los días en que recupera. Sebastián aprueba o
// confirma desde la oficina (licencias-permisos.js).
const PORTAL_EST_PERMISO = { pendiente: ['Pendiente', 'warn'], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'err'], anulado: ['Anulado', 'neutral'] };
const PORTAL_EST_RECUP = { programada: ['Programada', 'neutral'], informada: ['Por confirmar', 'warn'], confirmada: ['Confirmada', 'ok'], rechazada: ['Rechazada', 'err'] };
// "Programada" mientras no termina la jornada de ese día (estadoRecup en licencias-permisos.js).
const portalEstadoRecup = r => typeof estadoRecup === 'function' ? estadoRecup(r) : r.estado;
const portalFh = n => String(redondear(Number(n) || 0)).replace('.', ',') + ' h';

function portalSaldoPermisos() {
  const aprob = (vacPermisos || []).filter(x => x.estado === 'aprobado' && x.modalidad === 'recuperar').reduce((n, x) => n + Number(x.horas), 0);
  const recup = (vacRecuperaciones || []).filter(x => x.estado === 'confirmada').reduce((n, x) => n + Number(x.horas), 0);
  const informadas = (vacRecuperaciones || []).filter(x => x.estado === 'informada').reduce((n, x) => n + Number(x.horas), 0);
  return { porRecuperar: redondear(aprob - recup), informadas: redondear(informadas) };
}

function portalSeccionHoras() {
  const perm = vacPermisos || [], rec = vacRecuperaciones || [];
  const s = portalSaldoPermisos();
  const pendientes = perm.filter(x => x.estado === 'pendiente').length;
  const resumen = s.porRecuperar > 0 ? `<span class="portal-chip warn" style="white-space:nowrap">debes recuperar ${portalFh(s.porRecuperar)}</span>`
    : pendientes ? `<span class="portal-chip warn">${pendientes} pendiente${pendientes === 1 ? '' : 's'}</span>` : (perm.length ? 'al día' : '');
  const chip = ([t, c]) => `<span class="badge-estado ${c}" style="font-size:11px;padding:1px 8px">${t}</span>`;
  return portalDesplegable('horas', '<i class="ti ti-clock-hour-4" aria-hidden="true"></i> Mis permisos por horas', resumen, `
    <div class="portal-tarjeta">
      <div style="font-size:13px">${s.porRecuperar > 0
        ? `Debes recuperar <strong>${portalFh(s.porRecuperar)}</strong>. Cuando recuperes, avisa qué día y cuántas horas con el botón de abajo.`
        : 'No tienes horas pendientes por recuperar.'}${s.informadas ? ` Tienes ${portalFh(s.informadas)} informadas (programadas o esperando confirmación).` : ''}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="page-btn" style="padding:7px 12px" onclick="portalAbrirPermiso()"><i class="ti ti-clock-plus" aria-hidden="true"></i> Pedir permiso</button>
        <button class="page-btn" style="padding:7px 12px" onclick="portalAbrirRecuperacion()"><i class="ti ti-clock-check" aria-hidden="true"></i> Informar horas recuperadas</button>
      </div>
    </div>
    ${perm.length ? `<div class="portal-subtitulo" style="font-size:12.5px;font-weight:600;margin:10px 2px 6px">Mis permisos</div>
    <div class="portal-tarjeta" style="padding:4px 14px">${perm.map(x => `
      <div class="portal-fila-equipo">
        <div style="min-width:0">
          <div style="font-weight:500">${fDate(x.fecha)} · ${portalFh(x.horas)}</div>
          <div style="font-size:12px;color:var(--text-3)">${x.modalidad === 'recuperar' ? 'A recuperar' : 'Se descuenta del sueldo'}${x.motivo ? ' · ' + escapeHtml(x.motivo) : ''}</div>
          ${x.respuesta ? `<div style="font-size:12px;color:var(--text-2)">Respuesta: ${escapeHtml(x.respuesta)}</div>` : ''}
        </div>
        <div style="text-align:right">${chip(PORTAL_EST_PERMISO[x.estado])}
          ${x.estado === 'pendiente' ? `<div><button class="page-btn" style="padding:3px 8px;font-size:12px;margin-top:4px" onclick="portalAnularPermiso(${x.id}, this)">Anular</button></div>` : ''}</div>
      </div>`).join('')}</div>` : ''}
    ${rec.length ? `<div class="portal-subtitulo" style="font-size:12.5px;font-weight:600;margin:10px 2px 6px">Horas recuperadas</div>
    <div class="portal-tarjeta" style="padding:4px 14px">${rec.map(x => `
      <div class="portal-fila-equipo">
        <div style="min-width:0">
          <div style="font-weight:500">${fDate(x.fecha)} · ${portalFh(x.horas)}</div>
          ${x.detalle ? `<div style="font-size:12px;color:var(--text-3)">${escapeHtml(x.detalle)}</div>` : ''}
          ${x.respuesta ? `<div style="font-size:12px;color:var(--text-2)">Respuesta: ${escapeHtml(x.respuesta)}</div>` : ''}
        </div>
        <div style="text-align:right">${chip(PORTAL_EST_RECUP[portalEstadoRecup(x)])}
          ${x.estado === 'informada' ? `<div><button class="page-btn" style="padding:3px 8px;font-size:12px;margin-top:4px" onclick="portalQuitarRecuperacion(${x.id}, this)">Quitar</button></div>` : ''}</div>
      </div>`).join('')}</div>` : ''}
    <div class="portal-nota">Los permisos por horas <strong>no</strong> se descuentan de tus vacaciones: o recuperas las horas otro día, o se descuentan de tu remuneración.</div>`);
}

function portalModalSimple(id, titulo, sub, cuerpo) {
  cerrarTodosLosModales();
  portalRegistrarModal(id);
  const modal = document.createElement('div');
  modal.id = id;
  modal.className = 'modal-overlay';
  modal.onclick = e => { if (e.target === modal) cerrarTodosLosModales(); };
  modal.innerHTML = `
    <div class="modal-shell modal-sm" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div style="flex:1"><div style="font-size:16px;font-weight:600">${titulo}</div><div style="font-size:12px;color:var(--text-2);margin-top:2px">${sub}</div></div>
        <button onclick="cerrarTodosLosModales()" class="modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="modal-body">${cuerpo}</div>
    </div>`;
  document.body.appendChild(modal);
}

function portalAbrirPermiso() {
  // Medio día = 4 horas fijas (MEDIO_DIA_HORAS en licencias-permisos.js).
  const medio = typeof MEDIO_DIA_HORAS !== 'undefined' ? MEDIO_DIA_HORAS : 4;
  portalModalSimple('portal-permiso-overlay', 'Pedir permiso por horas', 'Jefatura lo revisará y verás la respuesta aquí.', `
    <div class="portal-fechas">
      <label>Día del permiso<input type="date" id="pp-fecha" value="${vacHoy()}"></label>
      <label>Horas<input type="number" id="pp-horas" min="0.5" max="12" step="0.5" placeholder="Ej. 2"></label>
    </div>
    <div style="margin:6px 0 12px"><button class="page-btn" type="button" style="padding:5px 10px;font-size:12.5px" onclick="document.getElementById('pp-horas').value='${medio}'">Medio día (${portalFh(medio)})</button></div>
    <div class="portal-paso-titulo" style="margin-top:4px">¿Qué pasa con esas horas?</div>
    <label class="portal-opcion"><input type="radio" name="pp-modo" value="recuperar" checked> <span><strong>Las recuperaré otro día.</strong> Después avisas aquí qué día recuperas y cuántas horas.</span></label>
    <label class="portal-opcion"><input type="radio" name="pp-modo" value="descontar"> <span><strong>Que se descuenten de mi sueldo.</strong></span></label>
    <label style="display:block;font-size:12.5px;color:var(--text-2);margin-top:10px">Motivo (opcional)
      <input type="text" id="pp-motivo" maxlength="300" placeholder="Ej.: control médico, trámite" style="width:100%;margin-top:4px;padding:8px 10px"></label>
    <div class="portal-aviso warn" style="margin-top:10px">Los permisos por horas no se descuentan de tus vacaciones.</div>
    <div id="pp-error" class="portal-aviso err" style="display:none;margin-top:10px"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
      <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cancelar</button>
      <button class="page-btn" style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="portalEnviarPermiso(this)">Enviar</button>
    </div>`);
}
async function portalEnviarPermiso(btn) {
  const err = document.getElementById('pp-error'); err.style.display = 'none';
  const modo = (document.querySelector('input[name="pp-modo"]:checked') || {}).value;
  btn.disabled = true;
  try {
    await rpcVac('portal_pedir_permiso', { p_fecha: document.getElementById('pp-fecha').value || null,
      p_horas: Number(document.getElementById('pp-horas').value) || null,
      p_motivo: document.getElementById('pp-motivo').value.trim() || null, p_modalidad: modo });
    await portalRecargar(); cerrarTodosLosModales(); portalRender();
    toast('Permiso enviado. Te avisaremos la respuesta aquí.');
  } catch (e) { err.textContent = e.message; err.style.display = 'block'; btn.disabled = false; }
}

function portalAbrirRecuperacion() {
  const s = portalSaldoPermisos();
  portalModalSimple('portal-recup-overlay', 'Informar horas recuperadas', s.porRecuperar > 0 ? `Debes recuperar ${portalFh(s.porRecuperar)}.` : 'Indica el día y las horas que recuperas.', `
    <div class="portal-fechas">
      <label>Día en que recuperas<input type="date" id="pr-fecha" value="${vacHoy()}"></label>
      <label>Horas recuperadas<input type="number" id="pr-horas" min="0.5" max="12" step="0.5" placeholder="Ej. 1,5"></label>
    </div>
    <label style="display:block;font-size:12.5px;color:var(--text-2);margin-top:10px">Detalle (opcional)
      <input type="text" id="pr-detalle" maxlength="300" placeholder="Ej.: me quedo hasta las 20:00" style="width:100%;margin-top:4px;padding:8px 10px"></label>
    <div style="font-size:12px;color:var(--text-2);margin-top:8px">Puedes avisarlo antes, si ya sabes qué día recuperarás. Queda <b>Programada</b>; al terminar la jornada de ese día, Jefatura confirma que se hizo y baja tu saldo. Máximo media hora extra por día.</div>
    <div id="pr-limite"></div>
    <div id="pr-error" class="portal-aviso err" style="display:none;margin-top:10px"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
      <button class="page-btn" style="padding:8px 14px" onclick="cerrarTodosLosModales()">Cancelar</button>
      <button class="page-btn" style="padding:8px 16px;background:var(--accent);color:#fff;border-color:var(--accent)" onclick="portalEnviarRecuperacion(this)">Enviar</button>
    </div>`);
  // Regla interna del recetario (POS-AD-28, 5.7): máximo media hora extra por día.
  document.getElementById('pr-horas').addEventListener('input', e => {
    const h = Number(e.target.value) || 0;
    document.getElementById('pr-limite').innerHTML = h > 0.5 ? `<div class="portal-aviso warn" style="margin-top:8px">Ojo: en el recetario se recupera como máximo <strong>media hora extra por día</strong>. Reparte tus horas en varios días.</div>` : '';
  });
}
async function portalEnviarRecuperacion(btn) {
  const err = document.getElementById('pr-error'); err.style.display = 'none';
  btn.disabled = true;
  try {
    await rpcVac('portal_informar_recuperacion', { p_fecha: document.getElementById('pr-fecha').value || null,
      p_horas: Number(document.getElementById('pr-horas').value) || null,
      p_detalle: document.getElementById('pr-detalle').value.trim() || null });
    await portalRecargar(); cerrarTodosLosModales(); portalRender();
    toast('Listo: Jefatura confirmará las horas recuperadas.');
  } catch (e) { err.textContent = e.message; err.style.display = 'block'; btn.disabled = false; }
}

async function portalAnularPermiso(id, btn) {
  if (!confirm('¿Anular este permiso pendiente?')) return;
  btn.disabled = true;
  try { await rpcVac('portal_anular_permiso', { p_id: id }); await portalRecargar(); portalRender(); toast('Permiso anulado'); }
  catch (e) { toast(e.message, 'err'); btn.disabled = false; }
}
async function portalQuitarRecuperacion(id, btn) {
  if (!confirm('¿Quitar este aviso de horas recuperadas?')) return;
  btn.disabled = true;
  try { await rpcVac('portal_anular_recuperacion', { p_id: id }); await portalRecargar(); portalRender(); toast('Aviso quitado'); }
  catch (e) { toast(e.message, 'err'); btn.disabled = false; }
}
