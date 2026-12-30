// ─── Competencia en licitaciones ────────────────────────────────────────────
// Órdenes de compra › Competencia en licitaciones.
// Resumen, Nuestras ofertas y Competidores usan SOLO los productos donde
// ofertó Bulfor (con_bulfor = true), con lo que ofertó la competencia en esos
// mismos productos. La pestaña "Licitaciones de la competencia" muestra todo
// lo que ofertó un competidor, también donde Bulfor no participó (pedido de
// Seba, 30-12-2026); se carga por competidor, al elegirlo.
// Datos: lic_lineas (un producto), lic_ofertas (cada empresa que ofertó) y
// lic_competidores (lista editable de competidores a seguir). Los carga cada
// lunes la sincronización competencia_licitaciones.py (Datos Abiertos de
// ChileCompra), que se actualiza con un mes o más de desfase.
// Aislado del resto de los menús: todo lo de aquí empieza con "cmp".

const CMP_RUT_BULFOR = '76.186.755-5';
const cmpState = {
  cargado: false, cargando: false,
  lineas: [], ofertas: [], competidores: [],
  porLinea: new Map(),        // clave_linea -> [ofertas]
  vista: 'resumen',           // resumen | ofertas | licitaciones | competidores
  q: '', resultado: 'todas', desde: '', hasta: '', competidor: 'todos', pagina: 1,
  // "Licitaciones de la competencia": datos por competidor (se cargan al elegirlo).
  cc: { rut: '', datos: {}, cargando: '', q: '', desde: '', hasta: '', donde: 'todas', resultado: 'todas', pagina: 1 },
  demo: new URLSearchParams(location.search).get('competencia_demo') === '1',
};
const CMP_POR_PAGINA = 15;

const cmpEsc = v => escapeHtml(v == null ? '' : String(v));
const cmpPeso = n => (n == null || isNaN(n)) ? '—' : '$\u00a0' + Number(n).toLocaleString('es-CL', { maximumFractionDigits: 2 });
const cmpFecha = s => { const a = String(s || '').slice(0, 10).split('-'); return a.length === 3 ? `${a[2]}-${a[1]}-${a[0]}` : '—'; };
const cmpPct = n => (n == null || !isFinite(n)) ? '—' : (n > 0 ? '+' : '') + n.toLocaleString('es-CL', { maximumFractionDigits: 1 }) + '%';
const cmpEditor = () => typeof sesionActual !== 'undefined' && sesionActual && sesionActual.rol === 'editor';
const cmpActivos = () => cmpState.competidores.filter(c => c.activo);
const cmpNombre = rut => (cmpState.competidores.find(c => c.rut === rut) || {}).nombre;

// Mediana (no se deja llevar por los casos de unidades distintas:
// un competidor que oferta por comprimido y otro por frasco).
function cmpMediana(arr) {
  const v = arr.filter(x => isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

async function cmpInit() {
  if (cmpState.cargado) { cmpRender(); return; }
  if (cmpState.cargando) return;
  cmpState.cargando = true;
  document.getElementById('cmp-contenido').innerHTML = '<div class="cmp-vacio">Cargando licitaciones…</div>';
  try {
    if (cmpState.demo && window.CMP_DEMO) {
      Object.assign(cmpState, JSON.parse(JSON.stringify(window.CMP_DEMO)));
    } else {
      const [lineas, ofertas, comp] = await Promise.all([
        fetchAll('lic_lineas', 'select=*&con_bulfor=eq.true&order=fecha_publicacion.desc'),
        fetchAll('lic_ofertas', 'select=clave_linea,rut_proveedor,proveedor,nombre_fantasia,precio_unitario,cantidad_ofertada,estado_oferta,seleccionada&con_bulfor=eq.true'),
        fetchAll('lic_competidores', 'select=*&order=nombre'),
      ]);
      cmpState.lineas = lineas; cmpState.ofertas = ofertas; cmpState.competidores = comp;
    }
    cmpIndexar();
    cmpState.cargado = true;
  } catch (e) {
    console.error(e);
    document.getElementById('cmp-contenido').innerHTML = '<div class="cmp-vacio">No se pudieron cargar los datos. Recarga la página.</div>';
    return;
  } finally {
    cmpState.cargando = false;
  }
  cmpRender();
}

// Agrupa las ofertas por producto y calcula, para cada producto, el precio de
// Bulfor, quién ganó y el resultado de Bulfor.
function cmpIndexar() {
  cmpState.porLinea = new Map();
  cmpState.ofertas.forEach(o => {
    if (!cmpState.porLinea.has(o.clave_linea)) cmpState.porLinea.set(o.clave_linea, []);
    cmpState.porLinea.get(o.clave_linea).push(o);
  });
  cmpState.lineas.forEach(l => cmpCalcularLinea(l, cmpState.porLinea.get(l.clave) || []));
  cmpState.porClave = new Map(cmpState.lineas.map(l => [l.clave, l]));
}

// Precio de Bulfor, ganadores y resultado de un producto a partir de sus ofertas.
function cmpCalcularLinea(l, ofs) {
  const b = ofs.find(o => o.rut_proveedor === CMP_RUT_BULFOR);
  const ganadoras = ofs.filter(o => o.seleccionada).sort((a, b2) => (a.precio_unitario ?? 1e18) - (b2.precio_unitario ?? 1e18));
  l._bulfor = b ? Number(b.precio_unitario) : null;
  l._bulforRechazada = b && b.estado_oferta === 'Rechazada';
  l._ganadoras = ganadoras;
  l._resultado = ganadoras.some(o => o.rut_proveedor === CMP_RUT_BULFOR) ? 'gano' : (ganadoras.length ? 'perdio' : 'sin');
  l._precioGanador = ganadoras.length ? Number(ganadoras[0].precio_unitario) : null;
  l._nOfertas = ofs.length;
  l._texto = [l.licitacion, l.descripcion, l.producto_generico, l.organismo, l.unidad_compradora,
    ...ofs.map(o => o.proveedor + ' ' + (o.nombre_fantasia || ''))].join(' ');
}

function cmpPrecioDe(clave, rut) {
  const o = (cmpState.porLinea.get(clave) || []).find(x => x.rut_proveedor === rut && x.estado_oferta !== 'Rechazada');
  return o ? Number(o.precio_unitario) : null;
}

function cmpNombreGanador(l) {
  if (!l._ganadoras.length) return '';
  return l._ganadoras.map(o => o.rut_proveedor === CMP_RUT_BULFOR ? 'Bulfor' : (cmpNombre(o.rut_proveedor) || o.nombre_fantasia || o.proveedor)).join(' / ');
}

function cmpRender() {
  const cont = document.getElementById('cmp-contenido');
  if (!cont) return;
  const tabs = [['resumen', 'Resumen'], ['ofertas', 'Nuestras ofertas'], ['licitaciones', 'Licitaciones de la competencia'], ['competidores', 'Competidores']];
  const ultima = cmpState.lineas.reduce((m, l) => (l.fecha_publicacion || '') > m ? l.fecha_publicacion : m, '');
  let html = `<div class="cmp-cab">
      <div class="fpp-status-tabs" id="cmp-tabs">${tabs.map(([k, t]) =>
        `<button class="fpp-status-tab${cmpState.vista === k ? ' active' : ''}" onclick="cmpVista('${k}')">${t}</button>`).join('')}</div>
      <div class="cmp-nota">Datos Abiertos de ChileCompra · última licitación cargada: ${cmpFecha(ultima)}</div>
    </div>`;
  if (!cmpState.lineas.length) html += '<div class="cmp-vacio">Aún no hay licitaciones cargadas.</div>';
  else if (cmpState.vista === 'resumen') html += cmpHtmlResumen();
  else if (cmpState.vista === 'ofertas') html += cmpHtmlOfertas();
  else if (cmpState.vista === 'licitaciones') html += cmpHtmlLicitaciones();
  else html += cmpHtmlCompetidores();
  cont.innerHTML = html;
  cmpEtiquetar(cont);
}

// En celular las tablas se ven como tarjetas y cada dato usa su data-label
// como etiqueta: se copia el título de la columna a cada celda.
function cmpEtiquetar(raiz) {
  raiz.querySelectorAll('table').forEach(t => {
    const titulos = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => {
      if (!td.dataset.label && titulos[i]) td.dataset.label = titulos[i];
    }));
  });
}

function cmpVista(v) { cmpState.vista = v; cmpState.pagina = 1; cmpRender(); }

// ─── Resumen ────────────────────────────────────────────────────────────────
function cmpEstadisticas(rut) {
  // Productos donde ofertaron Bulfor y esta empresa (oferta aceptada).
  const comunes = cmpState.lineas.filter(l => cmpPrecioDe(l.clave, rut) != null);
  const adj = comunes.filter(l => l._resultado !== 'sin');
  const ganados = comunes.filter(l => l._ganadoras.some(o => o.rut_proveedor === rut)).length;
  const conPrecio = comunes.filter(l => l._bulfor > 0);
  const difs = conPrecio.map(l => (cmpPrecioDe(l.clave, rut) / l._bulfor - 1) * 100);
  return {
    licitaciones: new Set(comunes.map(l => l.licitacion)).size,
    productos: comunes.length,
    ganados, pctGanados: adj.length ? 100 * ganados / adj.length : null,
    bulforGano: comunes.filter(l => l._resultado === 'gano').length,
    masBarato: conPrecio.filter(l => cmpPrecioDe(l.clave, rut) < l._bulfor).length,
    masCaro: conPrecio.filter(l => cmpPrecioDe(l.clave, rut) > l._bulfor).length,
    mediana: cmpMediana(difs),
    ultima: comunes.reduce((m, l) => (l.fecha_publicacion || '') > m ? l.fecha_publicacion : m, ''),
  };
}

function cmpHtmlResumen() {
  const L = cmpState.lineas;
  const gano = L.filter(l => l._resultado === 'gano').length;
  const perdio = L.filter(l => l._resultado === 'perdio').length;
  const sin = L.length - gano - perdio;
  const lic = new Set(L.map(l => l.licitacion)).size;
  const filas = cmpActivos().map(c => ({ c, e: cmpEstadisticas(c.rut) }))
    .sort((a, b) => b.e.productos - a.e.productos);
  const dif = m => m == null ? '—' : `<span class="${m < 0 ? 'cmp-rojo' : m > 0 ? 'cmp-verde' : ''}">${m < 0 ? cmpPct(m).replace('-', '') + ' más barato' : m > 0 ? cmpPct(m).replace('+', '') + ' más caro' : 'igual'}</span>`;
  return `
    <div class="stats cmp-kpis">
      <div class="stat"><div class="stat-label">Productos ofertados</div><div class="stat-val">${L.length.toLocaleString('es-CL')}</div><div class="cmp-sub">en ${lic} licitaciones</div></div>
      <div class="stat"><div class="stat-label">Ganados</div><div class="stat-val cmp-verde">${gano}</div><div class="cmp-sub">${gano + perdio ? Math.round(100 * gano / (gano + perdio)) + '% de los adjudicados' : ''}</div></div>
      <div class="stat"><div class="stat-label">Perdidos</div><div class="stat-val">${perdio}</div></div>
      <div class="stat"><div class="stat-label">Sin adjudicar</div><div class="stat-val">${sin}</div><div class="cmp-sub">abiertas, en evaluación o desiertas</div></div>
    </div>
    <div class="table-card tabla-centrada cmp-tabla">
      <table>
        <thead><tr><th>Competidor</th><th>Productos en común</th><th>Ganó</th><th>Bulfor le ganó</th><th>Más barato / más caro</th><th>Precio vs Bulfor</th><th>Última vez</th></tr></thead>
        <tbody>${filas.map(({ c, e }) => `
          <tr class="cmp-click" onclick="cmpVerCompetidor('${cmpEsc(c.rut)}')" title="Ver los productos donde coincidimos">
            <td class="cmp-izq"><strong>${cmpEsc(c.nombre)}</strong></td>
            <td>${e.productos}<div class="cmp-gris">en ${e.licitaciones} licitaciones</div></td>
            <td>${e.ganados}${e.pctGanados != null ? ` <span class="cmp-gris">(${Math.round(e.pctGanados)}%)</span>` : ''}</td>
            <td>${e.bulforGano}</td><td>${e.masBarato} / ${e.masCaro}</td>
            <td>${dif(e.mediana)}</td><td>${cmpFecha(e.ultima)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="cmp-ayuda">Se cuentan solo los productos donde ofertó Bulfor. Ganar no siempre es ser el más barato: se adjudica por puntaje (precio, plazo, experiencia…).
      La diferencia de precio usa la mediana porque algunos ofertan por comprimido y otros por frasco.</p>`;
}

function cmpVerCompetidor(rut) {
  cmpState.vista = 'ofertas'; cmpState.competidor = rut; cmpState.pagina = 1; cmpRender();
}

// ─── Nuestras ofertas ───────────────────────────────────────────────────────
// Resultado: "adjudicadas" = ganadas + perdidas (las que ya tienen ganador).
function cmpCalzaResultado(l, r) {
  if (r === 'todas') return true;
  if (r === 'adjudicadas') return l._resultado === 'gano' || l._resultado === 'perdio';
  return l._resultado === r;
}
// Filtros sin el de resultado (para contar cuántas hay en cada pestaña).
function cmpFiltradasSinResultado() {
  const q = cmpState.q.trim();
  return cmpState.lineas.filter(l => {
    // Rango de fechas (fecha de publicación de la licitación, solo el día)
    const f = String(l.fecha_publicacion || '').slice(0, 10);
    if (cmpState.desde && (!f || f < cmpState.desde)) return false;
    if (cmpState.hasta && (!f || f > cmpState.hasta)) return false;
    return (cmpState.competidor === 'todos' || cmpPrecioDe(l.clave, cmpState.competidor) != null) &&
      (!q || coincideBusqueda(l._texto, q));
  });
}
function cmpFiltradas() {
  return cmpFiltradasSinResultado().filter(l => cmpCalzaResultado(l, cmpState.resultado));
}
function cmpFecha2(campo, v) { cmpState[campo] = v || ''; cmpState.pagina = 1; cmpRender(); }
function cmpLimpiarFechas() { cmpState.desde = ''; cmpState.hasta = ''; cmpState.pagina = 1; cmpRender(); }

function cmpHtmlOfertas() {
  const lista = cmpFiltradas();
  const paginas = Math.max(1, Math.ceil(lista.length / CMP_POR_PAGINA));
  cmpState.pagina = Math.min(cmpState.pagina, paginas);
  const desde = (cmpState.pagina - 1) * CMP_POR_PAGINA;
  const base = cmpFiltradasSinResultado();
  const res = { todas: 'Todas', adjudicadas: 'Adjudicadas', gano: 'Ganadas', perdio: 'Perdidas', sin: 'Sin adjudicar' };
  const cuenta = k => base.filter(l => cmpCalzaResultado(l, k)).length;
  const fechas = cmpState.lineas.map(l => String(l.fecha_publicacion || '').slice(0, 10)).filter(Boolean).sort();
  const badge = l => l._resultado === 'gano' ? '<span class="cmp-badge cmp-b-gano">Ganó</span>'
    : l._resultado === 'perdio' ? '<span class="cmp-badge cmp-b-perdio">Perdió</span>' : '<span class="cmp-badge">Sin adjudicar</span>';
  // Mejor precio de la competencia (cualquier empresa distinta de Bulfor).
  const mejorOtro = l => {
    const o = (cmpState.porLinea.get(l.clave) || []).filter(x => x.rut_proveedor !== CMP_RUT_BULFOR && x.estado_oferta !== 'Rechazada' && x.precio_unitario != null)
      .sort((a, b) => a.precio_unitario - b.precio_unitario)[0];
    return o ? { p: Number(o.precio_unitario), n: cmpNombre(o.rut_proveedor) || o.nombre_fantasia || o.proveedor } : null;
  };
  const filas = lista.slice(desde, desde + CMP_POR_PAGINA).map(l => {
    const m = mejorOtro(l);
    const dif = l._bulfor && l._precioGanador ? (l._bulfor / l._precioGanador - 1) * 100 : null;
    return `<tr class="cmp-click" onclick="cmpAbrirFicha('${cmpEsc(l.clave)}')">
      <td>${cmpFecha(l.fecha_publicacion)}</td>
      <td class="cmp-izq cmp-prod"><div>${cmpEsc(l.descripcion || l.producto_generico)}</div><div class="cmp-gris">${cmpEsc(l.organismo)} · ${cmpEsc(l.licitacion)}</div></td>
      <td>${cmpEsc(l.unidad_medida || '')}</td>
      <td><strong>${cmpPeso(l._bulfor)}</strong>${l._bulforRechazada ? '<div class="cmp-gris">rechazada</div>' : ''}</td>
      <td>${m ? `${cmpPeso(m.p)}<div class="cmp-gris">${cmpEsc(m.n)}</div>` : '—'}</td>
      <td>${l._ganadoras.length ? `${cmpPeso(l._precioGanador)}<div class="cmp-gris">${cmpEsc(cmpNombreGanador(l))}</div>` : '—'}</td>
      <td>${badge(l)}${dif != null && l._resultado === 'perdio' ? `<div class="cmp-gris">${cmpPct(dif)} vs ganador</div>` : ''}</td>
    </tr>`;
  }).join('');
  return `
    <div class="toolbar cmp-toolbar">
      <div class="search-wrap"><span class="search-icon"><i class="ti ti-search"></i></span>
        <input type="text" id="cmp-q" placeholder="Buscar producto, hospital, licitación o empresa…" value="${cmpEsc(cmpState.q)}" oninput="cmpBuscar(this.value)">
      </div>
      <div class="cmp-fechas" role="group" aria-label="Rango de fechas de publicación">
        <label>Desde <input type="date" value="${cmpState.desde}" min="${fechas[0] || ''}" max="${cmpState.hasta || fechas[fechas.length - 1] || ''}" onchange="cmpFecha2('desde',this.value)"></label>
        <label>Hasta <input type="date" value="${cmpState.hasta}" min="${cmpState.desde || fechas[0] || ''}" max="${fechas[fechas.length - 1] || ''}" onchange="cmpFecha2('hasta',this.value)"></label>
        ${cmpState.desde || cmpState.hasta ? '<button type="button" class="cmp-limpiar" onclick="cmpLimpiarFechas()" title="Quitar el rango de fechas">✕</button>' : ''}
      </div>
      <select onchange="cmpFiltro('competidor',this.value)" aria-label="Competidor"><option value="todos">Con cualquier competidor</option>${cmpActivos().map(c => `<option value="${cmpEsc(c.rut)}"${cmpState.competidor === c.rut ? ' selected' : ''}>Donde ofertó ${cmpEsc(c.nombre)}</option>`).join('')}</select>
      <button class="page-btn" onclick="cmpExcel()" title="Descargar lo filtrado a Excel"><i class="ti ti-file-spreadsheet" aria-hidden="true"></i> Excel</button>
    </div>
    <div class="fpp-status-tabs cmp-resultados" role="group" aria-label="Resultado">${Object.entries(res).map(([k, t]) =>
      `<button type="button" class="fpp-status-tab${cmpState.resultado === k ? ' active' : ''}" aria-pressed="${cmpState.resultado === k}" onclick="cmpFiltro('resultado','${k}')">${t} <span class="cmp-cuenta">${cuenta(k).toLocaleString('es-CL')}</span></button>`).join('')}</div>
    <div class="cmp-info">${lista.length.toLocaleString('es-CL')} productos${cmpState.desde || cmpState.hasta ? ` · publicadas ${cmpState.desde ? 'desde el ' + cmpFecha(cmpState.desde) : ''}${cmpState.desde && cmpState.hasta ? ' ' : ''}${cmpState.hasta ? 'hasta el ' + cmpFecha(cmpState.hasta) : ''}` : ''}</div>
    <div class="table-card tabla-centrada cmp-tabla">
      <table>
        <thead><tr><th>Fecha</th><th>Producto</th><th>Unidad</th><th>Bulfor</th><th>Mejor precio competencia</th><th>Ganador</th><th>Resultado</th></tr></thead>
        <tbody>${filas || '<tr><td colspan="7" class="cmp-vacio">Sin resultados.</td></tr>'}</tbody>
      </table>
    </div>
    ${paginas > 1 ? `<div class="cmp-paginas">
      <button class="page-btn" ${cmpState.pagina <= 1 ? 'disabled' : ''} onclick="cmpPagina(-1)">‹ Anterior</button>
      <span>Página ${cmpState.pagina} de ${paginas}</span>
      <button class="page-btn" ${cmpState.pagina >= paginas ? 'disabled' : ''} onclick="cmpPagina(1)">Siguiente ›</button></div>` : ''}`;
}

let cmpTimerBuscar = null;
function cmpBuscar(v) {
  cmpState.q = v; cmpState.pagina = 1;
  clearTimeout(cmpTimerBuscar);
  cmpTimerBuscar = setTimeout(() => {
    cmpRender();
    const inp = document.getElementById('cmp-q');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }, 250);
}
function cmpFiltro(k, v) { cmpState[k] = v; cmpState.pagina = 1; cmpRender(); }
function cmpPagina(d) { cmpState.pagina += d; cmpRender(); document.getElementById('cmp-contenido')?.scrollIntoView({ block: 'start' }); }

// ─── Licitaciones de la competencia ─────────────────────────────────────────
// Todo lo que ofertó UN competidor, también donde Bulfor no participó. Se
// carga al elegir el competidor (son miles de ofertas en total) y queda en
// memoria mientras la página esté abierta.
async function cmpCargarCompetidor(rut) {
  const cc = cmpState.cc;
  if (cc.datos[rut] || cc.cargando === rut) return;
  cc.cargando = rut;
  try {
    const filas = await fetchAll('lic_ofertas',
      `select=clave_linea,precio_unitario,estado_oferta,seleccionada,lic_lineas(*)&rut_proveedor=eq.${encodeURIComponent(rut)}`);
    cc.datos[rut] = filas.filter(o => o.lic_lineas).map(o => {
      const l = o.lic_lineas;
      const ganadores = String(l.ruts_ganadores || '').split(',').filter(Boolean);
      return {
        ...l,
        _precio: o.precio_unitario != null ? Number(o.precio_unitario) : null,
        _rechazada: o.estado_oferta === 'Rechazada',
        // Resultado del competidor en ese producto
        _res: o.seleccionada ? 'gano' : (ganadores.length ? 'perdio' : 'sin'),
        _texto: [l.licitacion, l.descripcion, l.producto_generico, l.organismo, l.unidad_compradora, l.ganadores].join(' '),
      };
    }).sort((a, b) => String(b.fecha_publicacion || '').localeCompare(String(a.fecha_publicacion || '')));
  } catch (e) {
    console.error(e);
    cc.datos[rut] = null;
    toast('No se pudieron cargar las licitaciones de ese competidor.', 'err');
  } finally {
    cc.cargando = '';
  }
  if (cmpState.vista === 'licitaciones' && cc.rut === rut) cmpRender();
}

// Filtros de la vista. "sinDonde"/"sinResultado" dejan fuera ese filtro (para
// contar cuántas hay en cada pestaña).
function cmpLicFiltradas({ sinDonde = false, sinResultado = false } = {}) {
  const cc = cmpState.cc, q = cc.q.trim();
  return (cc.datos[cc.rut] || []).filter(l => {
    const f = String(l.fecha_publicacion || '').slice(0, 10);
    if (cc.desde && (!f || f < cc.desde)) return false;
    if (cc.hasta && (!f || f > cc.hasta)) return false;
    if (!sinDonde && cc.donde === 'sin' && l.con_bulfor) return false;
    if (!sinDonde && cc.donde === 'con' && !l.con_bulfor) return false;
    if (!sinResultado && cc.resultado !== 'todas' && l._res !== cc.resultado) return false;
    return !q || coincideBusqueda(l._texto, q);
  });
}

function cmpLicFiltro(k, v) { cmpState.cc[k] = v || ''; cmpState.cc.pagina = 1; cmpRender(); }
function cmpLicCompetidor(rut) { cmpState.cc.rut = rut; cmpState.cc.pagina = 1; cmpRender(); }
function cmpLicPagina(d) { cmpState.cc.pagina += d; cmpRender(); document.getElementById('cmp-contenido')?.scrollIntoView({ block: 'start' }); }
let cmpTimerLic = null;
function cmpLicBuscar(v) {
  cmpState.cc.q = v; cmpState.cc.pagina = 1;
  clearTimeout(cmpTimerLic);
  cmpTimerLic = setTimeout(() => {
    cmpRender();
    const inp = document.getElementById('cmp-lic-q');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }, 250);
}
// Clic en un hospital del recuadro: se busca por su nombre.
function cmpLicHospital(nombre) { cmpState.cc.q = nombre; cmpState.cc.pagina = 1; cmpRender(); }

function cmpHtmlLicitaciones() {
  const cc = cmpState.cc;
  const activos = cmpActivos();
  if (!activos.length) return '<div class="cmp-vacio">No hay competidores seguidos. Agrégalos en la pestaña Competidores.</div>';
  if (!activos.some(c => c.rut === cc.rut)) cc.rut = activos[0].rut;
  const nombre = cmpNombre(cc.rut);
  const selector = `<select onchange="cmpLicCompetidor(this.value)" aria-label="Competidor" class="cmp-sel-comp">${activos.map(c =>
    `<option value="${cmpEsc(c.rut)}"${c.rut === cc.rut ? ' selected' : ''}>${cmpEsc(c.nombre)}</option>`).join('')}</select>`;
  const datos = cc.datos[cc.rut];
  if (datos === undefined) {
    cmpCargarCompetidor(cc.rut);
    return `<div class="toolbar cmp-toolbar">${selector}</div><div class="cmp-vacio">Cargando las licitaciones de ${cmpEsc(nombre)}…</div>`;
  }
  if (datos === null) return `<div class="toolbar cmp-toolbar">${selector}</div><div class="cmp-vacio">No se pudieron cargar los datos. Recarga la página.</div>`;

  // Indicadores (con el rango de fechas y la búsqueda, sin pestañas)
  const base = cmpLicFiltradas({ sinDonde: true, sinResultado: true });
  const lic = new Set(base.map(l => l.licitacion)).size;
  const gano = base.filter(l => l._res === 'gano').length;
  const adj = base.filter(l => l._res !== 'sin').length;
  const sinB = base.filter(l => !l.con_bulfor);
  const licSinB = new Set(sinB.map(l => l.licitacion)).size;

  // Hospitales donde más ofertó (con los filtros actuales, sin el de resultado)
  const porHosp = new Map();
  cmpLicFiltradas({ sinResultado: true }).forEach(l => {
    const k = l.organismo || '—';
    const h = porHosp.get(k) || { nombre: k, productos: 0, lic: new Set(), gano: 0, conB: 0 };
    h.productos++; h.lic.add(l.licitacion); if (l._res === 'gano') h.gano++; if (l.con_bulfor) h.conB++;
    porHosp.set(k, h);
  });
  const hosp = [...porHosp.values()].sort((a, b) => b.productos - a.productos).slice(0, 12);

  const lista = cmpLicFiltradas();
  const paginas = Math.max(1, Math.ceil(lista.length / CMP_POR_PAGINA));
  cc.pagina = Math.min(Math.max(1, cc.pagina), paginas);
  const ini = (cc.pagina - 1) * CMP_POR_PAGINA;
  const cuentaDonde = cmpLicFiltradas({ sinDonde: true });
  const donde = { todas: 'Todas', sin: 'Donde Bulfor no participó', con: 'Donde coincidimos' };
  const nDonde = k => k === 'todas' ? cuentaDonde.length : cuentaDonde.filter(l => k === 'sin' ? !l.con_bulfor : l.con_bulfor).length;
  const fechas = datos.map(l => String(l.fecha_publicacion || '').slice(0, 10)).filter(Boolean).sort();
  const badge = r => r === 'gano' ? '<span class="cmp-badge cmp-b-gano">Ganó</span>'
    : r === 'perdio' ? '<span class="cmp-badge cmp-b-perdio">Perdió</span>' : '<span class="cmp-badge">Sin adjudicar</span>';
  const filas = lista.slice(ini, ini + CMP_POR_PAGINA).map(l => {
    const b = l.con_bulfor ? cmpState.porClave.get(l.clave) : null;
    return `<tr class="cmp-click" onclick="cmpAbrirFicha('${cmpEsc(l.clave)}')">
      <td>${cmpFecha(l.fecha_publicacion)}</td>
      <td class="cmp-izq cmp-prod"><div>${cmpEsc(l.descripcion || l.producto_generico)}</div><div class="cmp-gris">${cmpEsc(l.organismo)} · ${cmpEsc(l.licitacion)}</div></td>
      <td>${cmpEsc(l.unidad_medida || '')}</td>
      <td><strong>${cmpPeso(l._precio)}</strong>${l._rechazada ? '<div class="cmp-gris">rechazada</div>' : ''}</td>
      <td>${l.ganadores ? `${cmpPeso(l.precio_ganador)}<div class="cmp-gris">${cmpEsc(l.ganadores)}</div>` : '—'}</td>
      <td>${badge(l._res)}<div class="cmp-gris">${l.n_ofertas ? l.n_ofertas + (l.n_ofertas === 1 ? ' oferta' : ' ofertas') : ''}</div></td>
      <td>${l.con_bulfor ? (b ? cmpPeso(b._bulfor) : 'Sí') : '<span class="cmp-badge cmp-b-no">No participó</span>'}</td>
    </tr>`;
  }).join('');

  return `
    <div class="toolbar cmp-toolbar">
      ${selector}
      <div class="search-wrap"><span class="search-icon"><i class="ti ti-search"></i></span>
        <input type="text" id="cmp-lic-q" placeholder="Buscar producto, hospital o licitación…" value="${cmpEsc(cc.q)}" oninput="cmpLicBuscar(this.value)">
      </div>
      <div class="cmp-fechas" role="group" aria-label="Rango de fechas de publicación">
        <label>Desde <input type="date" value="${cc.desde}" min="${fechas[0] || ''}" max="${cc.hasta || fechas[fechas.length - 1] || ''}" onchange="cmpLicFiltro('desde',this.value)"></label>
        <label>Hasta <input type="date" value="${cc.hasta}" min="${cc.desde || fechas[0] || ''}" max="${fechas[fechas.length - 1] || ''}" onchange="cmpLicFiltro('hasta',this.value)"></label>
        ${cc.desde || cc.hasta ? '<button type="button" class="cmp-limpiar" onclick="cmpLicFiltro(\'desde\');cmpLicFiltro(\'hasta\')" title="Quitar el rango de fechas">✕</button>' : ''}
      </div>
      <select onchange="cmpLicFiltro('resultado',this.value)" aria-label="Resultado">${Object.entries({ todas: 'Cualquier resultado', gano: `Ganó ${nombre}`, perdio: `Perdió ${nombre}`, sin: 'Sin adjudicar' }).map(([k, t]) =>
        `<option value="${k}"${cc.resultado === k ? ' selected' : ''}>${cmpEsc(t)}</option>`).join('')}</select>
      <button class="page-btn" onclick="cmpLicExcel()" title="Descargar lo filtrado a Excel"><i class="ti ti-file-spreadsheet" aria-hidden="true"></i> Excel</button>
    </div>
    <div class="stats cmp-kpis">
      <div class="stat"><div class="stat-label">Productos ofertados</div><div class="stat-val">${base.length.toLocaleString('es-CL')}</div><div class="cmp-sub">en ${lic.toLocaleString('es-CL')} licitaciones</div></div>
      <div class="stat"><div class="stat-label">Ganó</div><div class="stat-val cmp-verde">${gano.toLocaleString('es-CL')}</div><div class="cmp-sub">${adj ? Math.round(100 * gano / adj) + '% de los adjudicados' : ''}</div></div>
      <div class="stat"><div class="stat-label">Donde Bulfor no participó</div><div class="stat-val">${sinB.length.toLocaleString('es-CL')}</div><div class="cmp-sub">productos en ${licSinB.toLocaleString('es-CL')} licitaciones</div></div>
      <div class="stat"><div class="stat-label">Hospitales y organismos</div><div class="stat-val">${new Set(base.map(l => l.organismo)).size.toLocaleString('es-CL')}</div></div>
    </div>
    ${hosp.length ? `<details class="cmp-hosp"><summary>Dónde más oferta ${cmpEsc(nombre)}</summary>
      <div class="table-card tabla-centrada cmp-tabla"><table>
        <thead><tr><th>Hospital u organismo</th><th>Productos</th><th>Licitaciones</th><th>Ganó</th><th>Con Bulfor</th></tr></thead>
        <tbody>${hosp.map(h => `<tr class="cmp-click" onclick="cmpLicHospital(this.dataset.n)" data-n="${cmpEsc(h.nombre)}" title="Ver solo este organismo">
          <td class="cmp-izq">${cmpEsc(h.nombre)}</td><td>${h.productos}</td><td>${h.lic.size}</td><td>${h.gano}</td>
          <td>${h.conB}${h.conB < h.productos ? ` <span class="cmp-gris">(${h.productos - h.conB} sin Bulfor)</span>` : ''}</td></tr>`).join('')}
        </tbody></table></div></details>` : ''}
    <div class="fpp-status-tabs cmp-resultados" role="group" aria-label="Participación de Bulfor">${Object.entries(donde).map(([k, t]) =>
      `<button type="button" class="fpp-status-tab${cc.donde === k ? ' active' : ''}" aria-pressed="${cc.donde === k}" onclick="cmpLicFiltro('donde','${k}')">${t} <span class="cmp-cuenta">${nDonde(k).toLocaleString('es-CL')}</span></button>`).join('')}</div>
    <div class="cmp-info">${lista.length.toLocaleString('es-CL')} productos</div>
    <div class="table-card tabla-centrada cmp-tabla">
      <table>
        <thead><tr><th>Fecha</th><th>Producto</th><th>Unidad</th><th>Precio ${cmpEsc(nombre)}</th><th>Ganador</th><th>Resultado ${cmpEsc(nombre)}</th><th>Bulfor</th></tr></thead>
        <tbody>${filas || '<tr><td colspan="7" class="cmp-vacio">Sin resultados.</td></tr>'}</tbody>
      </table>
    </div>
    ${paginas > 1 ? `<div class="cmp-paginas">
      <button class="page-btn" ${cc.pagina <= 1 ? 'disabled' : ''} onclick="cmpLicPagina(-1)">‹ Anterior</button>
      <span>Página ${cc.pagina} de ${paginas}</span>
      <button class="page-btn" ${cc.pagina >= paginas ? 'disabled' : ''} onclick="cmpLicPagina(1)">Siguiente ›</button></div>` : ''}
    <p class="cmp-ayuda">Incluye todas las licitaciones donde ofertó ${cmpEsc(nombre)} desde enero 2025, también las que Bulfor no ofertó.
      Los competidores que se agreguen después traen sus licitaciones desde la siguiente actualización (últimos 3 meses).</p>`;
}

function cmpLicExcel() {
  const cc = cmpState.cc, nombre = cmpNombre(cc.rut) || 'Competidor';
  const filas = cmpLicFiltradas().map(l => {
    const b = l.con_bulfor ? cmpState.porClave.get(l.clave) : null;
    return {
      'Fecha publicación': l.fecha_publicacion, 'Licitación': l.licitacion, 'Organismo': l.organismo,
      'Producto': l.descripcion || l.producto_generico, 'Unidad': l.unidad_medida, 'Cantidad pedida': l.cantidad,
      ['Precio ' + nombre]: l._precio, ['Oferta ' + nombre]: l._rechazada ? 'Rechazada' : 'Aceptada',
      ['Resultado ' + nombre]: { gano: 'Ganó', perdio: 'Perdió', sin: 'Sin adjudicar' }[l._res],
      'Ganador': l.ganadores || '', 'Precio ganador': l.precio_ganador, 'Ofertas en el producto': l.n_ofertas,
      'Bulfor participó': l.con_bulfor ? 'Sí' : 'No', 'Precio Bulfor': b ? b._bulfor : null,
      'Ficha Mercado Público': l.link,
    };
  });
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), 'Licitaciones');
  XLSX.writeFile(libro, `licitaciones_${nombre.replace(/\W+/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// Palabras que identifican el producto en la descripción del comprador: se
// quitan códigos, números, unidades y formas farmacéuticas (cada hospital las
// escribe distinto). "914-4034 CAPTOPRIL 5MG/ML X 30ML" → ["CAPTOPRIL"].
const CMP_RUIDO = new Set(('SKU DE DEL LA LAS LOS EL EN CON SIN POR PARA Y O X ML MG GR GRS GRAMO GRAMOS KG KILO LT LITRO UI MCG ' +
  'FCO FRASCO FRASCOS FC FRAS POMO TARRO SOBRE SOBRES CAJA UNIDAD UNIDADES ENVASE ENVASADO AMBAR TAPA JERINGA SELLO ' +
  'JARABE SOLUCION SOLUCIÓN ORAL SUSPENSION SUSPENSIÓN CAPSULA CAPSULAS CÁPSULA CÁPSULAS CP CPS COMPRIMIDO COMPRIMIDOS ' +
  'CREMA TOPICA TÓPICA GEL POLVO POLV PASTA UNGUENTO UNGÜENTO LOCION LOCIÓN GOTAS SIMPLE OFICINAL USP SABORIZADO ' +
  'MAGISTRAL MAGISTRALES PREPARADO FORMULA FÓRMULA JBE SOL SUSP').split(' '));
function cmpPalabrasClave(texto, max = 2) {
  const palabras = String(texto || '').toUpperCase().replace(/[^A-ZÁÉÍÓÚÜÑ0-9]+/g, ' ').split(' ')
    .filter(w => w.length >= 3 && !/\d/.test(w) && !CMP_RUIDO.has(w));
  return [...new Set(palabras)].slice(0, max).map(w => w.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

// ─── Ficha de un producto ───────────────────────────────────────────────────
// Todas las ofertas de ese producto (de menor a mayor precio) y el historial:
// otras veces que Bulfor ofertó el mismo producto (mismas palabras clave en
// la descripción; el código ONU es demasiado general para esto).
async function cmpAbrirFicha(clave) {
  let l = cmpState.porClave.get(clave), ofs0 = cmpState.porLinea.get(clave);
  if (!l) {
    // Producto donde Bulfor no ofertó: se trae con todas sus ofertas.
    try {
      const [ls, os] = await Promise.all([
        fetchAll('lic_lineas', `select=*&clave=eq.${encodeURIComponent(clave)}`),
        fetchAll('lic_ofertas', `select=clave_linea,rut_proveedor,proveedor,nombre_fantasia,precio_unitario,cantidad_ofertada,estado_oferta,seleccionada&clave_linea=eq.${encodeURIComponent(clave)}`),
      ]);
      if (!ls.length) return;
      l = ls[0]; ofs0 = os; cmpCalcularLinea(l, os);
    } catch (e) { console.error(e); toast('No se pudo abrir el producto.', 'err'); return; }
  }
  const ofs = (ofs0 || []).slice()
    .sort((a, b) => (a.estado_oferta === 'Rechazada') - (b.estado_oferta === 'Rechazada') || (a.precio_unitario ?? 1e18) - (b.precio_unitario ?? 1e18));
  const filasOf = ofs.map(o => {
    const esB = o.rut_proveedor === CMP_RUT_BULFOR;
    const dif = !esB && l._bulfor && o.precio_unitario != null ? (o.precio_unitario / l._bulfor - 1) * 100 : null;
    const nombre = esB ? 'Bulfor' : (cmpNombre(o.rut_proveedor) || o.nombre_fantasia || o.proveedor);
    return `<tr class="${esB ? 'cmp-fila-bulfor' : ''}">
      <td class="cmp-izq">${cmpEsc(nombre)}${!esB && !cmpNombre(o.rut_proveedor) ? `<div class="cmp-gris">${cmpEsc(o.proveedor)}</div>` : ''}</td>
      <td>${cmpPeso(o.precio_unitario)}</td><td>${dif == null ? '' : cmpPct(dif)}</td>
      <td>${o.estado_oferta === 'Rechazada' ? '<span class="cmp-gris">Rechazada</span>' : 'Aceptada'}</td>
      <td>${o.seleccionada ? '<span class="cmp-badge cmp-b-gano">Ganó</span>' : ''}</td></tr>`;
  }).join('');
  const clave2 = cmpPalabrasClave(l.descripcion || l.producto_generico);
  const hist = clave2.length ? cmpState.lineas.filter(x => x.clave !== clave &&
      clave2.every(w => cmpPalabrasClave(x.descripcion || x.producto_generico, 99).includes(w)))
    .sort((a, b) => String(b.fecha_publicacion).localeCompare(String(a.fecha_publicacion))).slice(0, 15) : [];
  const filasHist = hist.map(x => `<tr class="cmp-click" onclick="cmpAbrirFicha('${cmpEsc(x.clave)}')">
      <td>${cmpFecha(x.fecha_publicacion)}</td><td class="cmp-izq">${cmpEsc(x.descripcion || x.producto_generico)}<div class="cmp-gris">${cmpEsc(x.organismo)}</div></td>
      <td>${cmpEsc(x.unidad_medida || '')}</td><td>${cmpPeso(x._bulfor)}</td>
      <td>${x._ganadoras.length ? `${cmpPeso(x._precioGanador)}<div class="cmp-gris">${cmpEsc(cmpNombreGanador(x))}</div>` : '—'}</td></tr>`).join('');
  document.getElementById('cmp-ficha')?.remove();
  const modal = document.createElement('div');
  modal.id = 'cmp-ficha';
  modal.className = 'modal-overlay';
  modal.onclick = e => { if (e.target === modal) modal.remove(); };
  modal.innerHTML = `
    <div class="modal-shell modal-xl cmp-modal" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div>
          <div class="cmp-eyebrow">${cmpEsc(l.licitacion)} · ${cmpFecha(l.fecha_publicacion)} · ${cmpEsc(l.estado || '')}</div>
          <div class="cmp-titulo">${cmpEsc(l.descripcion || l.producto_generico)}</div>
          <div class="cmp-gris">${cmpEsc(l.organismo)}${l.unidad_compradora ? ' · ' + cmpEsc(l.unidad_compradora) : ''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          ${l.link ? `<a class="page-btn" href="${cmpEsc(l.link)}" target="_blank" rel="noopener">Ver en Mercado Público</a>` : ''}
          <button class="modal-close" aria-label="Cerrar" onclick="document.getElementById('cmp-ficha').remove()">✕</button>
        </div>
      </div>
      <div class="modal-body">
        <div class="cmp-franja">
          <div><span>Cantidad pedida</span><strong>${l.cantidad != null ? Number(l.cantidad).toLocaleString('es-CL') : '—'} ${cmpEsc(l.unidad_medida || '')}</strong></div>
          <div><span>Precio Bulfor</span><strong>${cmpPeso(l._bulfor)}</strong></div>
          <div><span>Ganador</span><strong>${l._ganadoras.length ? cmpEsc(cmpNombreGanador(l)) + ' · ' + cmpPeso(l._precioGanador) : 'Sin adjudicar'}</strong></div>
          <div><span>Ofertas</span><strong>${ofs.length}</strong></div>
        </div>
        <h4 class="cmp-h4">Ofertas en este producto</h4>
        <div class="table-card tabla-centrada cmp-tabla"><table>
          <thead><tr><th>Empresa</th><th>Precio unitario neto</th><th>vs Bulfor</th><th>Estado</th><th></th></tr></thead>
          <tbody>${filasOf}</tbody></table></div>
        ${l.con_bulfor === false ? '<p class="cmp-aviso">Bulfor no ofertó en este producto.</p>' : ''}
        <h4 class="cmp-h4">Otras veces que ofertamos este producto${clave2.length ? ` <span class="cmp-gris">(descripción con "${cmpEsc(clave2.join(' ').toLowerCase())}")</span>` : ''}</h4>
        ${hist.length ? `<div class="table-card tabla-centrada cmp-tabla"><table>
          <thead><tr><th>Fecha</th><th>Producto</th><th>Unidad</th><th>Bulfor</th><th>Ganador</th></tr></thead>
          <tbody>${filasHist}</tbody></table></div>` : '<div class="cmp-gris">No hay otras licitaciones con este producto.</div>'}
      </div>
    </div>`;
  document.body.appendChild(modal);
  cmpEtiquetar(modal);
}

// ─── Excel de lo filtrado ───────────────────────────────────────────────────
function cmpExcel() {
  const comp = cmpActivos();
  const filas = cmpFiltradas().map(l => {
    const f = {
      'Fecha publicación': l.fecha_publicacion, 'Licitación': l.licitacion, 'Organismo': l.organismo,
      'Producto': l.descripcion || l.producto_generico, 'Unidad': l.unidad_medida, 'Cantidad pedida': l.cantidad,
      'Precio Bulfor': l._bulfor,
    };
    comp.forEach(c => { f['Precio ' + c.nombre] = cmpPrecioDe(l.clave, c.rut); });
    f['Ganador'] = cmpNombreGanador(l);
    f['Precio ganador'] = l._precioGanador;
    f['Resultado Bulfor'] = { gano: 'Ganó', perdio: 'Perdió', sin: 'Sin adjudicar' }[l._resultado];
    f['Ficha Mercado Público'] = l.link;
    return f;
  });
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), 'Nuestras ofertas');
  XLSX.writeFile(libro, `competencia_licitaciones_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ─── Competidores ───────────────────────────────────────────────────────────
// Lista editable (solo editores). Abajo, sugerencias: empresas que más se
// cruzan con Bulfor y que no están en la lista.
function cmpHtmlCompetidores() {
  const ed = cmpEditor();
  const seguidos = new Set(cmpState.competidores.map(c => c.rut));
  const conteo = new Map();
  cmpState.ofertas.forEach(o => {
    if (o.rut_proveedor === CMP_RUT_BULFOR || seguidos.has(o.rut_proveedor) || o.estado_oferta === 'Rechazada') return;
    const c = conteo.get(o.rut_proveedor) || { rut: o.rut_proveedor, nombre: o.nombre_fantasia || o.proveedor, razon: o.proveedor, n: 0 };
    c.n++; conteo.set(o.rut_proveedor, c);
  });
  const sugeridos = [...conteo.values()].filter(c => c.n >= 5).sort((a, b) => b.n - a.n).slice(0, 15);
  return `
    <div class="table-card tabla-centrada cmp-tabla">
      <table>
        <thead><tr><th>Competidor</th><th>Razón social</th><th>RUT</th><th>Productos en común</th><th>Seguir</th>${ed ? '<th></th>' : ''}</tr></thead>
        <tbody>${cmpState.competidores.map(c => `
          <tr>
            <td class="cmp-izq"><strong>${cmpEsc(c.nombre)}</strong></td><td class="cmp-izq">${cmpEsc(c.razon_social || '')}</td>
            <td class="mono">${cmpEsc(c.rut)}</td><td>${cmpEstadisticas(c.rut).productos}</td>
            <td><input type="checkbox" ${c.activo ? 'checked' : ''} ${ed ? '' : 'disabled'} onchange="cmpActivar('${cmpEsc(c.rut)}',this.checked)" aria-label="Seguir a ${cmpEsc(c.nombre)}"></td>
            ${ed ? `<td><button class="page-btn" onclick="cmpQuitar('${cmpEsc(c.rut)}')">Quitar</button></td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="cmp-ayuda">Los competidores "seguidos" salen en el Resumen y en las columnas del Excel. ${ed ? '' : 'Solo los editores pueden cambiar la lista.'}</p>
    ${sugeridos.length ? `
    <h4 class="cmp-h4">Otras empresas que se cruzan con Bulfor</h4>
    <div class="table-card tabla-centrada cmp-tabla">
      <table>
        <thead><tr><th>Empresa</th><th>RUT</th><th>Productos en común</th>${ed ? '<th></th>' : ''}</tr></thead>
        <tbody>${sugeridos.map(s => `
          <tr><td class="cmp-izq">${cmpEsc(s.nombre)}${s.razon && s.razon !== s.nombre ? `<div class="cmp-gris">${cmpEsc(s.razon)}</div>` : ''}</td>
            <td class="mono">${cmpEsc(s.rut)}</td><td>${s.n}</td>
            ${ed ? `<td><button class="page-btn" onclick="cmpAgregar('${cmpEsc(s.rut)}')">＋ Seguir</button></td>` : ''}</tr>`).join('')}
        </tbody>
      </table>
    </div>` : ''}`;
}

async function cmpGuardarCompetidor(metodo, rut, cuerpo) {
  const ruta = 'lic_competidores' + (rut ? `?rut=eq.${encodeURIComponent(rut)}` : '');
  const res = await sb(ruta, { method: metodo, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  if (!res.ok) { toast('No se pudo guardar el cambio.', 'err'); return false; }
  return true;
}

async function cmpActivar(rut, activo) {
  if (!await cmpGuardarCompetidor('PATCH', rut, { activo })) { cmpRender(); return; }
  const c = cmpState.competidores.find(x => x.rut === rut);
  if (c) c.activo = activo;
  toast(activo ? 'Competidor seguido' : 'Competidor oculto del resumen');
  cmpRender();
}

async function cmpQuitar(rut) {
  const c = cmpState.competidores.find(x => x.rut === rut);
  if (!c || !await confirmModal(`¿Quitar a ${escapeHtml(c.nombre)} de la lista de competidores?\nSus ofertas siguen guardadas; puedes volver a agregarlo.`, { textoOk: 'Quitar' })) return;
  if (!await cmpGuardarCompetidor('DELETE', rut)) return;
  cmpState.competidores = cmpState.competidores.filter(x => x.rut !== rut);
  toast('Competidor quitado');
  cmpRender();
}

async function cmpAgregar(rut) {
  const o = cmpState.ofertas.find(x => x.rut_proveedor === rut);
  if (!o) return;
  const propuesto = o.nombre_fantasia || o.proveedor;
  const nombre = await promptModal('Nombre corto para mostrar:', propuesto);
  if (!nombre) return;
  const fila = { rut, nombre: nombre.trim(), razon_social: o.proveedor, activo: true };
  if (!await cmpGuardarCompetidor('POST', null, fila)) return;
  cmpState.competidores.push(fila);
  cmpState.competidores.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  toast(`${fila.nombre} agregado a los competidores`);
  cmpRender();
}
