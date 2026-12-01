-- ═══════════════════════════════════════════════════════════════════════════
-- AVISO DIARIO DE RECUPERACIONES POR CONFIRMAR (pedido de Seba, 01-12-2026)
--
-- Al terminar la jornada (lun–jue 17:45, vie 14:45) Seba recibe un correo con
-- las horas que los trabajadores dijeron que recuperarían ese día (o antes) y
-- que aún no confirma. El correo lo arma /api/aviso-recuperaciones en Vercel,
-- que corre solo una vez al día (Vercel Cron) y lee los datos con esta función.
--
-- La función se puede llamar con la clave pública, pero exige una clave
-- secreta guardada en el esquema `privado` (no expuesto por la API). La misma
-- clave está como CRON_SECRET en Vercel. El valor NO va en este archivo: se
-- carga aparte, directo en la base.
-- ═══════════════════════════════════════════════════════════════════════════

create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

create table if not exists privado.secretos (
  nombre text primary key,
  valor  text not null
);
revoke all on privado.secretos from public, anon, authenticated;

create or replace function public.rrhh_recuperaciones_por_confirmar(p_token text)
returns table (nombre text, fecha date, horas numeric, detalle text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_hoy date := (now() at time zone 'America/Santiago')::date;
begin
  if p_token is null or p_token is distinct from (select s.valor from privado.secretos s where s.nombre = 'aviso_recuperaciones') then
    raise exception 'No autorizado';
  end if;
  return query
    select pe.nombre, r.fecha, r.horas, r.detalle
      from public.permisos_recuperaciones r
      join public.personal pe on pe.id = r.personal_id
     where r.estado = 'informada' and r.fecha <= v_hoy
     order by r.fecha, pe.nombre;
end $$;

revoke all on function public.rrhh_recuperaciones_por_confirmar(text) from public;
grant execute on function public.rrhh_recuperaciones_por_confirmar(text) to anon, authenticated;
