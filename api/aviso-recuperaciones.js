// /api/aviso-recuperaciones.js
//
// Aviso diario a Sebastián (NOTIFY_EMAIL) con las horas de permiso que los
// trabajadores dijeron que recuperarían y que ya pasó la jornada de ese día,
// para que entre a la app y confirme si realmente se recuperaron.
//
// La llama Vercel Cron de lunes a viernes a las 22:00 UTC (vercel.json): son
// las 18:00/19:00 en Chile según el horario de verano, después del cierre de
// la jornada (lun–jue 17:45, vie 14:45). Si no hay nada que confirmar, no
// manda correo.
//
// Seguridad: solo responde si viene con "Authorization: Bearer <CRON_SECRET>"
// (Vercel Cron lo agrega solo cuando existe la variable CRON_SECRET). Con esa
// misma clave lee los datos mediante la función rrhh_recuperaciones_por_confirmar,
// que la compara con la guardada en la base. No usa la clave de servicio.
//
// Variables de entorno en Vercel: CRON_SECRET, RESEND_API_KEY y NOTIFY_EMAIL.

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://uodijcksuqaaovohutkf.supabase.co';
// Clave pública (anon): es la misma que ya va en index.html, no es secreta.
const SUPABASE_ANON = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVvZGlqY2tzdXFhYW92b2h1dGtmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0NDk1MTAsImV4cCI6MjA5NzAyNTUxMH0._gRO2Rp6eVD8u3aLJvhJPxLGfrZ9d9gMjqChQl7DyLQ';
const APP_URL = process.env.APP_URL || 'https://bulfor-oc-app-theta.vercel.app';

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
function fechaLarga(iso) {
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return `${DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]} ${d} de ${MESES[m - 1]}`;
}
const horasTxt = h => { const n = Number(h); return n === 0.5 ? '30 minutos' : `${String(n).replace('.', ',')} h`; };
function esc(t) {
  return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export default async function handler(req, res) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.authorization !== `Bearer ${secreto}`) return res.status(401).json({ error: 'No autorizado' });

  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/rrhh_recuperaciones_por_confirmar`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: secreto }),
    });
    if (!r.ok) throw new Error(`Supabase ${r.status}`);
    const filas = await r.json();
    if (!Array.isArray(filas) || !filas.length) return res.status(200).json({ ok: true, enviados: 0 });

    const html = `
      <p>Hola Sebastián:</p>
      <p>Estas recuperaciones de horas de permiso ya debían hacerse y falta que confirmes si realmente se hicieron:</p>
      <table cellpadding="6" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">
        <tr style="background:#F4ECE6"><th align="left">Trabajador</th><th align="left">Día</th><th align="left">Horas</th><th align="left">Detalle</th></tr>
        ${filas.map(f => `<tr><td>${esc(f.nombre)}</td><td>${esc(fechaLarga(f.fecha))}</td><td>${esc(horasTxt(f.horas))}</td><td>${esc(f.detalle || '—')}</td></tr>`).join('')}
      </table>
      <p>Confírmalas o recházalas en <a href="${APP_URL}">la app</a>: Recursos humanos › Vacaciones › Licencias y permisos.</p>`;
    const env = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || 'Bulfor Vacaciones <onboarding@resend.dev>',
        to: [process.env.NOTIFY_EMAIL],
        subject: `Horas recuperadas por confirmar (${filas.length})`,
        html,
      }),
    });
    if (!env.ok) throw new Error('Resend: ' + (await env.text()));
    return res.status(200).json({ ok: true, enviados: filas.length });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
