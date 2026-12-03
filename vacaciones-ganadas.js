// ═══════════════════════════════════════════════════════════════════════════
// VACACIONES QUE SE VAN GANANDO (feriado proporcional)
//
// Un período (ej. 26/27) se gana completo recién al cumplir el año
// (disponible_desde). Pero mes a mes el trabajador ya va acumulando su parte:
//
//   días por mes = días del año ÷ 12
//     · 15 días al año → 1,25 por mes (Código del Trabajo, art. 67 y 73)
//     · con progresivos (art. 68) se usan los del período: 16 → 1,33; 17 → 1,42
//
// Solo se cuentan MESES COMPLETOS, igual que el feriado proporcional del
// art. 73. El mes empieza a contar un año antes de disponible_desde (el
// aniversario anterior), así que no hay que cargar ningún dato nuevo.
//
// Para qué sirve: un adelanto (usar días del período antes de su fecha) es un
// acuerdo, no un derecho. Lo ganado a la fecha es el tope razonable para
// adelantar con respaldo. Pasarse NO se bloquea: solo se avisa.
//
// No guarda nada en la base: es un cálculo sobre vacPeriodos y el saldo de
// saldoDeTrabajador() (index.html), así que admin y portal ven lo mismo.
// ═══════════════════════════════════════════════════════════════════════════

// "12,75" — con coma, como el resto de la app.
const vgNum = n => String(redondear(n)).replace('.', ',');

// Suma meses a una fecha ISO. Si el día no existe en el mes de llegada
// (31 de abril), queda en el último día de ese mes.
function vgSumarMeses(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  const total = (a * 12 + (m - 1)) + n;
  const anio = Math.floor(total / 12), mes = total % 12;
  const ultimo = new Date(anio, mes + 1, 0).getDate();
  return `${anio}-${String(mes + 1).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
}

// Meses completos entre dos fechas: el mes cuenta recién el día en que se cumple.
function vgMesesCompletos(desde, hasta) {
  if (!desde || !hasta || hasta < desde) return 0;
  let k = 0;
  while (k < 1200 && vgSumarMeses(desde, k + 1) <= hasta) k++;
  return k;
}

// Cuánto lleva ganado un período a una fecha (hoy si no se indica).
// Devuelve null si el período no tiene fecha o ya se ganó completo.
//   ganado       → días acumulados por meses completos
//   adelantado   → días del período ya usados o pedidos (incluye los
//                  adelantados antes de la app, que están como ajuste negativo)
//   puedeAdelantar → ganado − adelantado (negativo = adelantó de más)
function ganadoDePeriodo(periodoId, fecha) {
  const per = vacPeriodos.find(p => p.id === periodoId);
  if (!per || !per.disponible_desde) return null;
  const f = fecha || vacHoy();
  if (per.disponible_desde <= f) return null;
  const detalle = saldoDeTrabajador(per.personal_id).periodos.find(p => p.id === periodoId);
  if (!detalle) return null;
  const anual = Number(per.dias_base || 0) + Number(per.dias_progresivos || 0);
  if (!anual) return null;
  const inicio = vgSumarMeses(per.disponible_desde, -12);
  const meses = Math.min(12, vgMesesCompletos(inicio, f));
  const porMes = anual / 12;
  const ganado = redondear(meses * porMes);
  // Lo que falta para el total del año es lo que ya se gastó (o adelantó antes de la app).
  const adelantado = Math.max(0, redondear(anual - detalle.disponibles));
  return {
    periodoId, periodo: per.periodo, desde: per.disponible_desde, inicio,
    anual, porMes, meses, ganado, adelantado,
    puedeAdelantar: redondear(ganado - adelantado),
    proximoMes: meses < 12 ? vgSumarMeses(inicio, meses + 1) : null,
  };
}

// Todos los períodos de un trabajador que todavía se están ganando.
function ganadosDeTrabajador(personalId, fecha) {
  return vacPeriodos.filter(p => p.personal_id === personalId)
    .sort((a, b) => a.anio_inicio - b.anio_inicio)
    .map(p => ganadoDePeriodo(p.id, fecha)).filter(Boolean);
}

// Línea corta bajo "Disponibles hoy" (listado y ficha), junto al "+16 del 26/27".
function htmlGanadoCorto(periodoId) {
  const g = ganadoDePeriodo(periodoId);
  if (!g) return '';
  return g.puedeAdelantar < 0
    ? `<div style="color:var(--red)">adelantó ${vgNum(-g.puedeAdelantar)} más de lo ganado</div>`
    : `<div style="color:var(--text-2)">ganados ${vgNum(g.ganado)} · puede adelantar ${vgNum(g.puedeAdelantar)}</div>`;
}

// Barra: lo ganado sobre el total del año, con lo ya adelantado marcado encima.
function vgBarra(g) {
  const pct = n => Math.max(0, Math.min(100, n / g.anual * 100)).toFixed(1);
  return `<div style="position:relative;height:10px;border-radius:5px;background:var(--border);overflow:hidden;margin:8px 0 6px" role="img" aria-label="Ganados ${vgNum(g.ganado)} de ${g.anual} días; adelantados ${vgNum(g.adelantado)}">
      <div style="position:absolute;inset:0 auto 0 0;width:${pct(g.ganado)}%;background:var(--green);opacity:.35"></div>
      <div style="position:absolute;inset:0 auto 0 0;width:${pct(g.adelantado)}%;background:${g.adelantado > g.ganado ? 'var(--red)' : 'var(--amber)'}"></div>
    </div>`;
}

// Tarjeta de la ficha del trabajador (administración).
function htmlTarjetaGanados(personalId) {
  const lista = ganadosDeTrabajador(personalId);
  if (!lista.length) return '';
  return `
    <div style="font-size:14px;font-weight:600;margin-bottom:10px">Vacaciones que se van ganando</div>
    <div class="table-card" style="padding:14px 18px;margin-bottom:22px">
      ${lista.map(g => `
        <div style="margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:13px">
            <strong>Período ${escapeHtml(g.periodo)}</strong>
            <span style="color:var(--text-3);font-size:12px">se gana completo el ${fDate(g.desde)}</span>
          </div>
          ${vgBarra(g)}
          <div style="font-size:12.5px;color:var(--text-2);line-height:1.6">
            Lleva <strong>${g.meses} de 12 meses</strong> completos: ha ganado <strong>${vgNum(g.ganado)}</strong> de los ${g.anual} días del año (${vgNum(g.porMes)} por mes).
            Ya usó o pidió por adelantado <strong>${vgNum(g.adelantado)}</strong>.
            ${g.puedeAdelantar >= 0
              ? `Puede adelantar con respaldo <strong style="color:var(--green)">${vgNum(g.puedeAdelantar)}</strong> día${g.puedeAdelantar === 1 ? '' : 's'}.`
              : `<span style="color:var(--red)"><strong>Adelantó ${vgNum(-g.puedeAdelantar)} día${-g.puedeAdelantar === 1 ? '' : 's'} más de lo que ha ganado.</strong></span>`}
            ${g.proximoMes ? `<span style="color:var(--text-3)">El ${fDate(g.proximoMes)} suma ${vgNum(g.porMes)} más.</span>` : ''}
          </div>
        </div>`).join('')}
      <div style="font-size:11.5px;color:var(--text-3);border-top:1px solid var(--border);padding-top:8px">
        Cada mes completo trabajado suma los días del año ÷ 12 (15 días → 1,25 por mes; con progresivos, un poco más). Es la misma cuenta del feriado proporcional (Código del Trabajo, art. 73). Adelantar más de lo ganado se puede, pero queda como acuerdo con la jefatura.
      </div>
    </div>`;
}

// Aviso en el detalle de una solicitud que adelanta días: compara contra lo
// que habrá ganado el día en que empiezan las vacaciones.
function avisoGanadoSolicitud(sol) {
  if (!sol || sol.estado === 'cancelado' || sol.estado === 'rechazado') return '';
  const tramos = vacDistribucion.filter(d => d.solicitud_id === sol.id);
  const avisos = tramos.map(t => {
    const g = ganadoDePeriodo(t.periodo_id, sol.fecha_inicio);
    if (!g) return '';
    const exceso = redondear(g.adelantado - g.ganado);
    return exceso > 0
      ? `<div style="margin-top:6px;color:var(--red)"><strong>Pasa lo ganado:</strong> al ${fDate(sol.fecha_inicio)} habrá ganado ${vgNum(g.ganado)} días del ${escapeHtml(g.periodo)} y, contando esta solicitud, lleva ${vgNum(g.adelantado)} adelantados (${vgNum(exceso)} más de lo ganado). Se puede aprobar igual si lo acordaron.</div>`
      : `<div style="margin-top:6px;color:var(--text-2)">Al ${fDate(sol.fecha_inicio)} habrá ganado ${vgNum(g.ganado)} días del ${escapeHtml(g.periodo)}; contando esta solicitud lleva ${vgNum(g.adelantado)} adelantados. Está dentro de lo ganado.</div>`;
  }).join('');
  return avisos;
}

// ─── Portal del trabajador ─────────────────────────────────────────────────
// Dentro del desplegable de un período que todavía no se puede usar.
function portalHtmlGanado(periodoId) {
  const g = ganadoDePeriodo(periodoId);
  if (!g) return '';
  return `<div style="font-size:12px;color:var(--text-2);margin-top:8px;line-height:1.6">
      Este período lo vas ganando mes a mes: llevas <strong>${g.meses} de 12 meses</strong> y has ganado <strong>${vgNum(g.ganado)}</strong> de los ${g.anual} días del año (${vgNum(g.porMes)} por mes).
      ${g.adelantado ? `Ya usaste o pediste ${vgNum(g.adelantado)}. ` : ''}
      ${g.puedeAdelantar >= 0
        ? `Puedes adelantar hasta <strong>${vgNum(g.puedeAdelantar)}</strong>, siempre conversado con Jefatura.`
        : `<span style="color:var(--amber)">Ya adelantaste ${vgNum(-g.puedeAdelantar)} más de lo que has ganado.</span>`}
    </div>`;
}

// Al pedir: si la solicitud adelanta días, dice cuánto habrá ganado para entonces.
// `tramos` = [{periodo_id, dias}] de sugerirDistribucion; `desde` = inicio pedido.
function portalAvisoGanado(tramos, desde) {
  return tramos.map(t => {
    const g = ganadoDePeriodo(t.periodo_id, desde);
    if (!g) return '';
    const total = redondear(g.adelantado + Number(t.dias));
    return total > g.ganado
      ? `<div class="portal-aviso warn" style="margin-top:8px">Al ${fDate(desde)} habrás ganado <strong>${vgNum(g.ganado)}</strong> días del período ${escapeHtml(g.periodo)} y con esta solicitud llevarías ${vgNum(total)} adelantados: <strong>${vgNum(redondear(total - g.ganado))} más de lo ganado</strong>. Conversa esto con Jefatura antes de enviar.</div>`
      : `<div style="font-size:12px;color:var(--text-2);margin-top:6px">Al ${fDate(desde)} habrás ganado ${vgNum(g.ganado)} días del período ${escapeHtml(g.periodo)}: esta solicitud está dentro de lo ganado.</div>`;
  }).join('');
}
