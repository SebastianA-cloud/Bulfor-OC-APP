// ─── CRUZAR CARTOLA (Cobranza) ──────────────────────────────────────────────
// Algunos hospitales le pagan directo a Bulfor pero NO aparecen en el listado
// de pagos que se sube a la app (no informan el pago en ese sistema), así que
// sus facturas quedaban "pendientes" aunque la plata ya estaba en el banco.
// Este módulo lee las cartolas de la cuenta corriente (Excel del banco),
// toma los abonos "PAGO RECIBIDO PRV <RUT>" (o "… RUT <RUT>", como los de
// Omesa) y los cruza con las facturas pendientes de ese mismo RUT.
//
// Reglas (a propósito conservadoras):
//  - Solo propone calces EXACTOS: el abono es igual al peso a 1, 2 o 3
//    facturas pendientes del mismo RUT, emitidas antes del abono. Si hay
//    varias combinaciones posibles, se usa la de facturas más antiguas.
//  - Si paga Tesorería (TGR, RUT 60.805.000-0, que paga por varios
//    hospitales), solo se acepta una factura de monto exacto y únicamente si
//    todas las candidatas son del mismo hospital. Cualquier otro RUT que no
//    tenga facturas en la app queda "Sin calce" (no se adivina a quién le paga).
//  - Un abono que ya está registrado en la app (facturas pagadas de ese RUT
//    cuya suma por fecha de pago da el mismo monto, ±20 días) se ignora, así
//    se puede subir la misma cartola dos veces sin duplicar nada.
//  - Nada se guarda sin que la persona revise la lista y confirme. Solo se
//    marcan facturas que siguen sin fecha de pago, con fecha_pago = fecha del
//    abono y estado_pago = "Pagado (cruce cartola: exacto)".
//  - Lo que no calza queda en "Sin calce" para revisarlo a mano.
//  - Algunos clientes transfieren sin RUT en la glosa (ej. "TRANSFER DE SIRAK
//    LTDA"). Esos se reconocen por el nombre con CT_PAGADORES_POR_NOMBRE y se
//    tratan como si el abono viniera del RUT de ese cliente.

const CT_ESTADO = 'Pagado (cruce cartola: exacto)';
const CT_DIAS_REGISTRADO = 20;
const CT_RUT_TGR = '60805000-0';
// Clientes que pagan con "TRANSFER DE <nombre>" (sin RUT): patrón de la glosa → RUT del cliente en la app
const CT_PAGADORES_POR_NOMBRE = [
  { patron: /TRANSFER DE SIRAK/i, rut: '76026253-6' },   // Sirak Prestaciones Clínicas (pedido de Seba, 23-12-2026)
];
let ctPropuesta = null;   // último resultado del cruce, para el botón "Marcar"

// RUT sin puntos, en mayúscula y sin ceros a la izquierda ("061608502-6" → "61608502-6")
function ctRut(s) {
  return String(s || '').toUpperCase().replace(/[.\s]/g, '').replace(/^0+/, '');
}

// "1.234.567" o 1234567 → 1234567 (los montos de la cartola vienen con puntos de miles)
function ctNumero(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Math.round(v);
  const limpio = String(v).replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
  return limpio ? Math.round(parseFloat(limpio)) : 0;
}

// "02/01/2026" (o fecha de Excel) → "2026-01-02". Sin pasar por Date para no
// correr el día por la zona horaria.
function ctFecha(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return excelSerialToISO(v).slice(0, 10);
  const m = String(v).trim().match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

function ctDias(a, b) {
  return Math.abs((new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / 86400000);
}

function ctLeerArchivo(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = ev => resolve(XLSX.read(ev.target.result, { type: 'array' }));
    reader.onerror = () => reject(new Error('No se pudo leer ' + file.name));
    reader.readAsArrayBuffer(file);
  });
}

// Saca los abonos de una cartola. Busca la fila de títulos ("Fecha",
// "Descripción", "Depósitos y Abono"…) en vez de asumir una posición fija.
function ctAbonosDeLibro(wb) {
  const abonos = [];
  wb.SheetNames.forEach(nombre => {
    const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, defval: null, raw: false });
    const iTit = filas.findIndex(f => f.some(c => /^fecha$/i.test(String(c || '').trim())) && f.some(c => /descrip/i.test(String(c || ''))));
    if (iTit === -1) return;
    const tit = filas[iTit].map(c => String(c || '').trim().toLowerCase());
    const iFecha = tit.findIndex(t => t === 'fecha');
    const iDesc = tit.findIndex(t => t.includes('descrip'));
    const iDoc = tit.findIndex(t => t.includes('documento'));
    const iAbono = tit.findIndex(t => t.includes('dep') || t.includes('abono'));
    if (iFecha < 0 || iDesc < 0 || iAbono < 0) return;
    filas.slice(iTit + 1).forEach(f => {
      const fecha = ctFecha(f[iFecha]);
      const monto = ctNumero(f[iAbono]);
      const desc = String(f[iDesc] || '');
      // "PAGO RECIBIDO PRV <RUT>" (lo normal) o "ABONO TRANS. FONDOS AUTOSERVICIO RUT <RUT>" (así paga Omesa)
      const rut = (desc.match(/(?:PRV|RUT)\s+0*(\d{7,9}-[\dKk])/) || [])[1] || (CT_PAGADORES_POR_NOMBRE.find(p => p.patron.test(desc)) || {}).rut;
      if (fecha && monto > 0 && rut) abonos.push({ fecha, monto, rut: ctRut(rut), doc: iDoc >= 0 ? String(f[iDoc] || '') : '', desc });
    });
  });
  return abonos;
}

// Busca 1, 2 o 3 facturas cuya suma sea exactamente el monto (más antiguas primero).
function ctCombinacion(candidatas, monto) {
  const c = candidatas.slice(0, 40);
  for (const f of c) if (f._total === monto) return [f];
  for (let i = 0; i < c.length; i++)
    for (let j = i + 1; j < c.length; j++)
      if (c[i]._total + c[j]._total === monto) return [c[i], c[j]];
  for (let i = 0; i < c.length; i++)
    for (let j = i + 1; j < c.length; j++) {
      const r = monto - c[i]._total - c[j]._total;
      if (r <= 0) continue;
      for (let k = j + 1; k < c.length; k++) if (c[k]._total === r) return [c[i], c[j], c[k]];
    }
  return null;
}

function ctCruzar(abonos) {
  // Facturas válidas (sin anular ni rechazar), con su total con IVA y RUT normalizado
  const validas = facturasPago
    .filter(f => !f.anulada && estadoFusionadoPago(f) !== 'N')
    .map(f => Object.assign(f, { _total: Math.round(montoConIVAPago(f)), _rut: ctRut(f.rut_hospital) }));
  const rutsConFacturas = new Set(validas.map(f => f._rut));
  const abiertas = validas.filter(f => !f.fecha_pago).sort((a, b) => (a.fecha_emision || '').localeCompare(b.fecha_emision || ''));
  const usadas = new Set();

  // Pagos ya registrados, agrupados por RUT + fecha de pago (un abono suele cubrir varias facturas del mismo día)
  const grupos = {};
  validas.filter(f => f.fecha_pago).forEach(f => {
    const k = f._rut + '|' + f.fecha_pago;
    (grupos[k] = grupos[k] || { rut: f._rut, fecha: f.fecha_pago, suma: 0, facturas: [] });
    grupos[k].suma += f._total; grupos[k].facturas.push(f);
  });
  const gruposLista = Object.values(grupos);
  const gruposUsados = new Set();
  const facturasPagadasUsadas = new Set();

  const res = { proponer: [], sinCalce: [], registrados: [], total: abonos.length };
  abonos.sort((a, b) => a.fecha.localeCompare(b.fecha) || b.monto - a.monto).forEach(ab => {
    const rutConocido = rutsConFacturas.has(ab.rut);
    // 1) ¿Ya registrado?
    const g = gruposLista.find(g => !gruposUsados.has(g) && (!rutConocido || g.rut === ab.rut) && g.suma === ab.monto && ctDias(g.fecha, ab.fecha) <= CT_DIAS_REGISTRADO);
    if (g) { gruposUsados.add(g); res.registrados.push(ab); return; }
    const p = validas.find(f => f.fecha_pago && !facturasPagadasUsadas.has(f) && (!rutConocido || f._rut === ab.rut) && f._total === ab.monto && ctDias(f.fecha_pago, ab.fecha) <= CT_DIAS_REGISTRADO);
    if (p) { facturasPagadasUsadas.add(p); res.registrados.push(ab); return; }
    // Abonos que ya se cruzaron antes (incluido el cruce "estimado" del Sótero, donde
    // un abono cubre partes de varias facturas y la suma no calza): misma fecha y RUT
    if (validas.some(f => f._rut === ab.rut && f.fecha_pago === ab.fecha && /cruce cartola/i.test(f.estado_pago || ''))) { res.registrados.push(ab); return; }

    // 2) Calce exacto con facturas pendientes
    const cands = abiertas.filter(f => !usadas.has(f) && (f.fecha_emision || '') <= ab.fecha && (!rutConocido || f._rut === ab.rut));
    let calce = null;
    if (rutConocido) calce = ctCombinacion(cands, ab.monto);
    else if (ab.rut === CT_RUT_TGR) {
      // Tesorería paga por otros: solo 1 factura exacta, y todas las candidatas del mismo hospital
      const exactas = cands.filter(f => f._total === ab.monto);
      if (exactas.length && new Set(exactas.map(f => f._rut)).size === 1) calce = [exactas[0]];
    }
    if (calce) { calce.forEach(f => usadas.add(f)); res.proponer.push({ ab, facturas: calce }); }
    else res.sinCalce.push(ab);
  });
  return res;
}

async function cruzarCartolas(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  try {
    const todos = [];
    for (const file of files) todos.push(...ctAbonosDeLibro(await ctLeerArchivo(file)));
    // Las cartolas se traslapan en los días de corte: quitar abonos repetidos
    const vistos = new Set();
    const abonos = todos.filter(a => { const k = `${a.fecha}|${a.doc}|${a.monto}|${a.rut}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
    if (!abonos.length) { toast('No encontré abonos "PAGO RECIBIDO PRV" en esos archivos. ¿Son cartolas de la cuenta corriente?', 'err'); return; }
    ctPropuesta = ctCruzar(abonos);
    ctMostrarResultado(files.length);
  } catch (e) {
    console.error(e);
    toast('No se pudo leer la cartola: ' + e.message, 'err');
  } finally {
    const input = document.getElementById('pagos-file-cartola');
    if (input) input.value = '';
  }
}

function ctMostrarResultado(nArchivos) {
  const r = ctPropuesta;
  const nombre = f => escapeHtml(nombreHosp(f.hospital) || f.hospital || '—');
  const montoTot = r.proponer.reduce((s, p) => s + p.ab.monto, 0);
  const filas = r.proponer.map((p, i) => `
    <tr>
      <td><input type="checkbox" class="ct-chk" data-i="${i}" checked aria-label="Marcar abono del ${fDate(p.ab.fecha)}"></td>
      <td>${fDate(p.ab.fecha)}</td>
      <td style="text-align:right">${clp(p.ab.monto)}</td>
      <td>${nombre(p.facturas[0])}${p.facturas[0]._rut !== p.ab.rut ? `<div class="ct-nota">Pagó ${p.ab.rut === CT_RUT_TGR ? 'Tesorería (TGR)' : 'RUT ' + escapeHtml(p.ab.rut)}</div>` : ''}</td>
      <td>${p.facturas.map(f => `${escapeHtml(f.factura)} <span class="ct-nota">(${fDate(f.fecha_emision)} · ${clp(f._total)})</span>`).join('<br>')}</td>
    </tr>`).join('');
  const sinCalce = r.sinCalce.map(a => `<tr><td>${fDate(a.fecha)}</td><td style="text-align:right">${clp(a.monto)}</td><td>${escapeHtml(a.rut)}</td><td>${escapeHtml(a.doc)}</td></tr>`).join('');

  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.style.zIndex = '2000';
  const cerrar = () => modal.remove();
  modal.onclick = e => { if (e.target === modal) cerrar(); };
  modal.innerHTML = `
    <div class="modal-shell modal-xl ct-shell" onclick="event.stopPropagation()">
      <div class="fm-titulo">Cruce con cartola</div>
      <p class="ct-resumen">Leí ${nArchivos} archivo${nArchivos === 1 ? '' : 's'} con <b>${r.total}</b> pagos de instituciones.
        <b>${r.registrados.length}</b> ya estaban registrados en la app,
        <b>${r.proponer.length}</b> calzan exacto con facturas pendientes (${clp(montoTot)}) y
        <b>${r.sinCalce.length}</b> no calzan.</p>
      ${r.proponer.length ? `
      <h4 class="ct-sub">Pagos que calzan exacto — revisa y desmarca lo que no corresponda</h4>
      <div class="ct-tabla-wrap"><table class="panel-tabla ct-tabla">
        <thead><tr><th></th><th>Fecha abono</th><th style="text-align:right">Monto</th><th>Hospital</th><th>Factura(s)</th></tr></thead>
        <tbody>${filas}</tbody></table></div>` : '<p class="ct-resumen">No hay pagos nuevos para marcar.</p>'}
      ${r.sinCalce.length ? `
      <details class="ct-sin-calce"><summary>Pagos sin calce (${r.sinCalce.length}) — revisar a mano</summary>
        <p class="ct-nota">El monto no coincide con 1 a 3 facturas pendientes de ese RUT (puede pagar varias facturas juntas, una parcial o algo que no es factura).</p>
        <div class="ct-tabla-wrap"><table class="panel-tabla ct-tabla">
          <thead><tr><th>Fecha</th><th style="text-align:right">Monto</th><th>RUT que paga</th><th>N° doc banco</th></tr></thead>
          <tbody>${sinCalce}</tbody></table></div>
      </details>` : ''}
      <div class="fm-botones">
        <button class="page-btn" id="ct-cerrar">Cerrar</button>
        ${r.proponer.length ? `<button class="page-btn fm-ok" id="ct-marcar">Marcar como pagadas</button>` : ''}
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector('#ct-cerrar').onclick = cerrar;
  const btn = modal.querySelector('#ct-marcar');
  if (btn) {
    const actualizarBoton = () => {
      const sel = [...modal.querySelectorAll('.ct-chk:checked')].map(c => r.proponer[c.dataset.i]);
      const n = sel.reduce((s, p) => s + p.facturas.length, 0);
      btn.textContent = `Marcar ${n} factura${n === 1 ? '' : 's'} como pagada${n === 1 ? '' : 's'}`;
      btn.disabled = n === 0;
    };
    modal.querySelectorAll('.ct-chk').forEach(c => c.addEventListener('change', actualizarBoton));
    actualizarBoton();
    btn.onclick = async () => {
      const sel = [...modal.querySelectorAll('.ct-chk:checked')].map(c => r.proponer[c.dataset.i]);
      if (await ctMarcar(sel)) cerrar();
    };
  }
  modalAccesible(modal, cerrar, modal.querySelector('#ct-cerrar'));
}

async function ctMarcar(seleccion) {
  const n = seleccion.reduce((s, p) => s + p.facturas.length, 0);
  if (!n) return false;
  const ok = await confirmModal(`Se marcarán ${n} facturas como pagadas, con la fecha del abono y el estado "${CT_ESTADO}".\n\nSolo se tocan facturas que siguen sin fecha de pago.`, { textoOk: 'Marcar', peligro: false });
  if (!ok) return false;
  let hechas = 0, fallas = 0;
  for (const p of seleccion) {
    for (const f of p.facturas) {
      try {
        // fecha_pago=is.null: si alguien la marcó mientras tanto, no se pisa
        const res = await sb(`facturas_pago?id=eq.${f.id}&fecha_pago=is.null`, {
          method: 'PATCH',
          body: JSON.stringify({ fecha_pago: p.ab.fecha, estado_pago: CT_ESTADO, updated_at: new Date().toISOString() })
        });
        if (!res.ok) throw new Error(res.status);
        f.fecha_pago = p.ab.fecha; f.estado_pago = CT_ESTADO;
        hechas++;
      } catch (e) { console.error('No se pudo marcar la factura', f.factura, e); fallas++; }
    }
  }
  if (typeof renderPagosVista === 'function') renderPagosVista();
  toast(fallas ? `Marcadas ${hechas}; ${fallas} no se pudieron guardar.` : `Listo: ${hechas} facturas marcadas como pagadas.`, fallas ? 'err' : 'ok');
  return hechas > 0;
}
