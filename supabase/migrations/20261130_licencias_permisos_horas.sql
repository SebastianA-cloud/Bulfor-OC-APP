-- ═══════════════════════════════════════════════════════════════════════════
-- VACACIONES — licencias/ausencias, permisos por horas y choques de fechas
--
-- Pedido de Seba (30-11-2026), reglas nuevas del POS-AD-28:
--  1. Dos personas del equipo no pueden salir de vacaciones en la misma fecha:
--     el portal ya no deja enviar una solicitud que choque con las vacaciones
--     (aprobadas o pendientes) de un compañero.
--  2. Si hay alguien con licencia médica u otra ausencia, no se aprueban
--     vacaciones en esas fechas: tabla nueva personal_ausencias, que también
--     bloquea el envío desde el portal y se ve en el calendario del equipo
--     solo como "Ausente" (sin el motivo, que es dato sensible).
--  3. Permisos por horas o medios días (permisos_horas): se piden (desde el
--     portal o los registra la oficina) indicando si esas horas se
--     RECUPERARÁN otro día o se DESCONTARÁN de la remuneración. NO se
--     descuentan de las vacaciones (decisión de Seba). Las horas a recuperar
--     forman un saldo; el trabajador va informando qué día recupera y cuántas
--     horas (permisos_recuperaciones) y la oficina lo confirma.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── Jornada diaria de cada trabajador (para calcular "medio día") ─────────
-- 8,4 h = jornada de 42 horas semanales repartida de lunes a viernes.
alter table public.personal add column if not exists horas_dia numeric(4,2) not null default 8.4
  check (horas_dia > 0 and horas_dia <= 12);
comment on column public.personal.horas_dia is 'Horas de una jornada diaria; sirve para calcular medio día en los permisos por horas.';

alter table public.vacaciones_bitacora drop constraint if exists vacaciones_bitacora_entidad_check;
alter table public.vacaciones_bitacora add constraint vacaciones_bitacora_entidad_check
  check (entidad = any (array['personal','periodo','solicitud','distribucion','ausencia','permiso','recuperacion']));

-- ─── Licencias y ausencias ─────────────────────────────────────────────────
create table if not exists public.personal_ausencias (
  id           bigint generated always as identity primary key,
  personal_id  bigint not null references public.personal(id) on delete cascade,
  tipo         text   not null default 'licencia' check (tipo in ('licencia','permiso','otra')),
  fecha_inicio date   not null,
  fecha_fin    date   not null,
  observacion  text,
  creado_por   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (fecha_fin >= fecha_inicio)
);
create index if not exists personal_ausencias_fechas on public.personal_ausencias (fecha_inicio, fecha_fin);
comment on table public.personal_ausencias is 'Licencias médicas y otras ausencias. Mientras alguien está ausente no se aprueban vacaciones de otros (POS-AD-28).';

-- ─── Permisos por horas o medios días ──────────────────────────────────────
create table if not exists public.permisos_horas (
  id              bigint generated always as identity primary key,
  personal_id     bigint not null references public.personal(id) on delete cascade,
  fecha           date   not null,
  horas           numeric(5,2) not null check (horas > 0 and horas <= 12),
  motivo          text,
  -- recuperar: las devuelve trabajando otro día; descontar: se descuentan del sueldo.
  modalidad       text   not null default 'recuperar' check (modalidad in ('recuperar','descontar')),
  estado          text   not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado','anulado')),
  origen          text   not null default 'app' check (origen in ('app','portal')),
  respuesta       text,
  creado_por      text,
  actualizado_por text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists permisos_horas_personal on public.permisos_horas (personal_id, fecha);
comment on table public.permisos_horas is 'Permisos por horas o medios días. Se recuperan otro día o se descuentan de la remuneración; nunca de las vacaciones (POS-AD-28).';

-- Días en que el trabajador recupera horas de permiso. Lo informa él (portal)
-- o la oficina; cuenta para el saldo cuando la oficina lo confirma.
create table if not exists public.permisos_recuperaciones (
  id              bigint generated always as identity primary key,
  personal_id     bigint not null references public.personal(id) on delete cascade,
  fecha           date   not null,
  horas           numeric(5,2) not null check (horas > 0 and horas <= 12),
  detalle         text,
  estado          text   not null default 'informada' check (estado in ('informada','confirmada','rechazada')),
  origen          text   not null default 'app' check (origen in ('app','portal')),
  respuesta       text,
  creado_por      text,
  actualizado_por text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists permisos_recuperaciones_personal on public.permisos_recuperaciones (personal_id, fecha);
comment on table public.permisos_recuperaciones is 'Horas recuperadas de permisos: el trabajador informa el día y las horas; la oficina confirma.';

-- ─── RLS: igual que las demás tablas de vacaciones ─────────────────────────
alter table public.personal_ausencias enable row level security;
alter table public.permisos_horas          enable row level security;
alter table public.permisos_recuperaciones enable row level security;
do $$
declare t text;
begin
  foreach t in array array['personal_ausencias','permisos_horas','permisos_recuperaciones'] loop
    execute format('drop policy if exists leer_autenticados on public.%I', t);
    execute format('drop policy if exists escribir_editores on public.%I', t);
    execute format('drop policy if exists actualizar_editores on public.%I', t);
    execute format('drop policy if exists eliminar_editores on public.%I', t);
    execute format('drop policy if exists sin_trabajadores on public.%I', t);
    execute format('create policy leer_autenticados on public.%I for select to authenticated using (true)', t);
    execute format($p$create policy escribir_editores on public.%I for insert to authenticated
                     with check ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor')$p$, t);
    execute format($p$create policy actualizar_editores on public.%I for update to authenticated
                     using ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor')
                     with check ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor')$p$, t);
    execute format($p$create policy eliminar_editores on public.%I for delete to authenticated
                     using ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor')$p$, t);
    -- Bloquea a las cuentas del portal de vacaciones (regla de CLAUDE.md).
    execute format($p$create policy sin_trabajadores on public.%I as restrictive for all to authenticated
                     using (not (select public.es_trabajador()))
                     with check (not (select public.es_trabajador()))$p$, t);
  end loop;
end $$;

-- ─── Portal: pedir y anular permisos por horas ─────────────────────────────
create or replace function public.portal_pedir_permiso(p_fecha date, p_horas numeric, p_motivo text, p_modalidad text)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_pid   bigint := public.portal_mi_ficha();
  v_email text   := coalesce(auth.jwt() ->> 'email', 'trabajador');
  v_hoy   date   := (now() at time zone 'America/Santiago')::date;
  v_id    bigint;
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa. Habla con Sebastián.'; end if;
  if p_fecha is null then raise exception 'Indica el día del permiso.'; end if;
  if p_fecha < v_hoy - 30 or p_fecha > v_hoy + 180 then raise exception 'La fecha del permiso está fuera de rango.'; end if;
  if p_horas is null or p_horas <= 0 or p_horas > 12 then raise exception 'Indica cuántas horas (entre 0,5 y 12).'; end if;
  if p_modalidad not in ('recuperar','descontar') then raise exception 'Indica si recuperarás las horas o se descontarán.'; end if;
  if length(coalesce(p_motivo, '')) > 300 then raise exception 'El motivo es demasiado largo (máximo 300 caracteres).'; end if;
  insert into public.permisos_horas (personal_id, fecha, horas, motivo, modalidad, estado, origen, creado_por, actualizado_por)
  values (v_pid, p_fecha, p_horas, nullif(trim(p_motivo), ''), p_modalidad, 'pendiente', 'portal', v_email, v_email)
  returning id into v_id;
  insert into public.vacaciones_bitacora (entidad, entidad_id, personal_id, accion, detalle, usuario)
  values ('permiso', v_id, v_pid, 'crear',
          format('Permiso pedido desde el portal · %s · %s h · %s', p_fecha, public.vac_num(p_horas),
                 case p_modalidad when 'recuperar' then 'a recuperar' else 'a descontar de la remuneración' end), v_email);
  return v_id;
end $$;

create or replace function public.portal_anular_permiso(p_id bigint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid bigint := public.portal_mi_ficha(); v_email text := coalesce(auth.jwt() ->> 'email', 'trabajador');
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa.'; end if;
  update public.permisos_horas set estado = 'anulado', actualizado_por = v_email, updated_at = now()
   where id = p_id and personal_id = v_pid and estado = 'pendiente';
  if not found then raise exception 'Solo puedes anular permisos que estén pendientes.'; end if;
  insert into public.vacaciones_bitacora (entidad, entidad_id, personal_id, accion, detalle, usuario)
  values ('permiso', p_id, v_pid, 'estado', 'Anulado por el trabajador desde el portal', v_email);
end $$;

-- ─── Portal: informar y anular recuperaciones de horas ─────────────────────
create or replace function public.portal_informar_recuperacion(p_fecha date, p_horas numeric, p_detalle text)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_pid   bigint := public.portal_mi_ficha();
  v_email text   := coalesce(auth.jwt() ->> 'email', 'trabajador');
  v_hoy   date   := (now() at time zone 'America/Santiago')::date;
  v_id    bigint;
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa. Habla con Sebastián.'; end if;
  if p_fecha is null then raise exception 'Indica el día en que recuperas.'; end if;
  if p_fecha < v_hoy - 60 or p_fecha > v_hoy + 90 then raise exception 'La fecha está fuera de rango.'; end if;
  if p_horas is null or p_horas <= 0 or p_horas > 12 then raise exception 'Indica cuántas horas (entre 0,5 y 12).'; end if;
  if length(coalesce(p_detalle, '')) > 300 then raise exception 'El detalle es demasiado largo (máximo 300 caracteres).'; end if;
  insert into public.permisos_recuperaciones (personal_id, fecha, horas, detalle, estado, origen, creado_por, actualizado_por)
  values (v_pid, p_fecha, p_horas, nullif(trim(p_detalle), ''), 'informada', 'portal', v_email, v_email)
  returning id into v_id;
  insert into public.vacaciones_bitacora (entidad, entidad_id, personal_id, accion, detalle, usuario)
  values ('recuperacion', v_id, v_pid, 'crear',
          format('Recuperación informada desde el portal · %s · %s h', p_fecha, public.vac_num(p_horas)), v_email);
  return v_id;
end $$;

create or replace function public.portal_anular_recuperacion(p_id bigint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid bigint := public.portal_mi_ficha(); v_email text := coalesce(auth.jwt() ->> 'email', 'trabajador');
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa.'; end if;
  delete from public.permisos_recuperaciones where id = p_id and personal_id = v_pid and estado = 'informada';
  if not found then raise exception 'Solo puedes quitar recuperaciones que aún no estén confirmadas.'; end if;
  insert into public.vacaciones_bitacora (entidad, entidad_id, personal_id, accion, detalle, usuario)
  values ('recuperacion', p_id, v_pid, 'borrar', 'Quitada por el trabajador desde el portal', v_email);
end $$;

revoke all on function public.portal_pedir_permiso(date,numeric,text,text) from public, anon;
revoke all on function public.portal_anular_permiso(bigint) from public, anon;
revoke all on function public.portal_informar_recuperacion(date,numeric,text) from public, anon;
revoke all on function public.portal_anular_recuperacion(bigint) from public, anon;
grant execute on function public.portal_pedir_permiso(date,numeric,text,text) to authenticated;
grant execute on function public.portal_anular_permiso(bigint) to authenticated;
grant execute on function public.portal_informar_recuperacion(date,numeric,text) to authenticated;
grant execute on function public.portal_anular_recuperacion(bigint) to authenticated;

-- ─── Portal: calendario con ausencias (solo "ausente", sin motivo) ─────────
create or replace function public.portal_calendario(p_desde date, p_hasta date)
returns table (nombre text, fecha_inicio date, fecha_fin date, propia boolean, estado text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_pid bigint := public.portal_mi_ficha();
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa.'; end if;
  if p_hasta - p_desde > 400 then raise exception 'Rango de fechas demasiado amplio.'; end if;
  return query
    select * from (
      select pe.nombre, s.fecha_inicio, s.fecha_fin, (pe.id = v_pid), s.estado
        from public.vacaciones_solicitudes s
        join public.personal pe on pe.id = s.personal_id
       where s.estado in ('aprobado', 'pendiente') and pe.estado = 'activo'
         and s.fecha_inicio <= p_hasta and s.fecha_fin >= p_desde
      union all
      -- Ausencias: solo "ausente", nunca el tipo ni la observación.
      select pe.nombre, a.fecha_inicio, a.fecha_fin, (pe.id = v_pid), 'ausente'::text
        from public.personal_ausencias a
        join public.personal pe on pe.id = a.personal_id
       where pe.estado = 'activo' and a.fecha_inicio <= p_hasta and a.fecha_fin >= p_desde
    ) x order by 2;
end $$;

-- ─── Portal: mis datos ahora incluye mis permisos, recuperaciones y jornada ─
create or replace function public.portal_mis_datos()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_pid bigint := public.portal_mi_ficha();
begin
  if v_pid is null then
    raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa. Habla con Sebastián.';
  end if;
  return jsonb_build_object(
    'trabajador', (select jsonb_build_object('id', id, 'nombre', nombre, 'cargo', cargo,
                          'fecha_ingreso', fecha_ingreso, 'email', email, 'estado', estado, 'horas_dia', horas_dia)
                     from public.personal where id = v_pid),
    'periodos', coalesce((select jsonb_agg(to_jsonb(p) - 'created_at' - 'updated_at' order by p.anio_inicio)
                            from public.vacaciones_periodos p where p.personal_id = v_pid), '[]'::jsonb),
    -- La respuesta de quien aprueba (motivo de rechazo, etc.) sale de la bitácora.
    'solicitudes', coalesce((select jsonb_agg(
                              (to_jsonb(s) - 'creado_por' - 'actualizado_por') || jsonb_build_object(
                                'respuesta', (select b.detalle from public.vacaciones_bitacora b
                                               where b.entidad = 'solicitud' and b.entidad_id = s.id
                                                 and b.accion = 'estado' and b.detalle is not null
                                               order by b.created_at desc limit 1))
                              order by s.fecha_inicio desc)
                               from public.vacaciones_solicitudes s where s.personal_id = v_pid), '[]'::jsonb),
    'distribucion', coalesce((select jsonb_agg(to_jsonb(d) - 'created_at')
                                from public.vacaciones_distribucion d
                                join public.vacaciones_solicitudes s on s.id = d.solicitud_id
                               where s.personal_id = v_pid), '[]'::jsonb),
    'permisos', coalesce((select jsonb_agg((to_jsonb(h) - 'creado_por' - 'actualizado_por' - 'created_at' - 'updated_at') order by h.fecha desc, h.id desc)
                            from public.permisos_horas h where h.personal_id = v_pid), '[]'::jsonb),
    'recuperaciones', coalesce((select jsonb_agg((to_jsonb(r) - 'creado_por' - 'actualizado_por' - 'created_at' - 'updated_at') order by r.fecha desc, r.id desc)
                                  from public.permisos_recuperaciones r where r.personal_id = v_pid), '[]'::jsonb),
    'feriados', coalesce((select jsonb_object_agg(fecha, nombre) from public.feriados), '{}'::jsonb)
  );
end $$;

-- ─── Portal: pedir vacaciones (ahora bloquea choques y ausencias) ──────────
create or replace function public.portal_solicitar(p_inicio date, p_fin date, p_obs text default null)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_pid    bigint := public.portal_mi_ficha();
  v_email  text   := coalesce(auth.jwt() ->> 'email', 'trabajador');
  v_hoy    date   := (now() at time zone 'America/Santiago')::date;
  v_dias   numeric;
  v_resto  numeric;
  v_usa    numeric;
  v_disp   numeric;
  v_total  numeric := 0;
  v_id     bigint;
  v_dist   text;
  v_adel   numeric := 0;
  v_choque text;
  r        record;
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa. Habla con Sebastián.'; end if;
  if p_inicio is null or p_fin is null then raise exception 'Indica la fecha de inicio y de término.'; end if;
  if p_fin < p_inicio then raise exception 'La fecha de término es anterior a la de inicio.'; end if;
  if p_inicio < v_hoy then raise exception 'No se pueden pedir vacaciones en fechas pasadas.'; end if;
  if p_fin - p_inicio > 90 then raise exception 'El tramo es demasiado largo (máximo 90 días corridos por solicitud).'; end if;
  if length(coalesce(p_obs, '')) > 500 then raise exception 'El comentario es demasiado largo (máximo 500 caracteres).'; end if;

  select count(*) into v_dias
    from generate_series(p_inicio, p_fin, interval '1 day') g(d)
   where extract(isodow from g.d) < 6
     and not exists (select 1 from public.feriados f where f.fecha = g.d::date);
  if v_dias = 0 then raise exception 'Esas fechas no tienen días hábiles: son fin de semana o feriado.'; end if;

  if exists (select 1 from public.vacaciones_solicitudes
              where personal_id = v_pid and estado in ('pendiente','aprobado')
                and fecha_inicio <= p_fin and fecha_fin >= p_inicio) then
    raise exception 'Ya tienes vacaciones pedidas o aprobadas que se cruzan con esas fechas.';
  end if;

  -- Regla del POS-AD-28: dos personas del equipo no salen en la misma fecha.
  select string_agg(distinct split_part(pe.nombre, ' ', 1), ', ') into v_choque
    from public.vacaciones_solicitudes s join public.personal pe on pe.id = s.personal_id
   where s.personal_id <> v_pid and s.estado in ('pendiente','aprobado')
     and pe.estado = 'activo' and s.fecha_inicio <= p_fin and s.fecha_fin >= p_inicio;
  if v_choque is not null then
    raise exception 'Esas fechas chocan con las vacaciones de %. Dos personas no pueden salir a la vez: conversa con tu equipo y elige otras fechas.', v_choque;
  end if;
  -- Y no se aprueban vacaciones mientras un compañero está con licencia u otra ausencia.
  select string_agg(distinct split_part(pe.nombre, ' ', 1), ', ') into v_choque
    from public.personal_ausencias a join public.personal pe on pe.id = a.personal_id
   where a.personal_id <> v_pid and pe.estado = 'activo' and a.fecha_inicio <= p_fin and a.fecha_fin >= p_inicio;
  if v_choque is not null then
    raise exception 'En esas fechas % estará ausente. Mientras falte alguien no se aprueban vacaciones: elige otras fechas.', v_choque;
  end if;

  -- Saldo total disponible (aprobadas y pendientes ya lo consumen).
  select coalesce(sum(p.dias_totales - public.vac_dias_usados(p.id)), 0) into v_total
    from public.vacaciones_periodos p where p.personal_id = v_pid;
  if v_dias > v_total then
    raise exception 'Pides % días hábiles, pero tienes % disponibles.', public.vac_num(v_dias), public.vac_num(greatest(v_total, 0));
  end if;

  insert into public.vacaciones_solicitudes
    (personal_id, fecha_inicio, fecha_fin, dias_habiles, estado, observaciones,
     excepcion_saldo, origen, creado_por, actualizado_por)
  values (v_pid, p_inicio, p_fin, v_dias, 'pendiente', nullif(trim(p_obs), ''),
          false, 'portal', v_email, v_email)
  returning id into v_id;

  v_resto := v_dias;
  for r in select p.id, p.dias_totales, p.disponible_desde from public.vacaciones_periodos p
            where p.personal_id = v_pid order by p.anio_inicio loop
    exit when v_resto <= 0;
    v_disp := r.dias_totales - public.vac_dias_usados(r.id);
    if v_disp > 0 then
      v_usa := least(v_disp, v_resto);
      insert into public.vacaciones_distribucion (solicitud_id, periodo_id, dias) values (v_id, r.id, v_usa);
      v_resto := v_resto - v_usa;
      -- Días de un período que aún no se puede usar en la fecha de inicio = adelanto.
      if r.disponible_desde is not null and r.disponible_desde > p_inicio then v_adel := v_adel + v_usa; end if;
    end if;
  end loop;
  if v_resto > 0 then raise exception 'No alcanza el saldo para cubrir esos días.'; end if;

  perform public.vac_verificar_saldo(v_pid, null);

  select string_agg(pe.periodo || ': ' || public.vac_num(d.dias), ', ' order by pe.anio_inicio) into v_dist
    from public.vacaciones_distribucion d join public.vacaciones_periodos pe on pe.id = d.periodo_id
   where d.solicitud_id = v_id;
  insert into public.vacaciones_bitacora (entidad, entidad_id, personal_id, accion, detalle, usuario)
  values ('solicitud', v_id, v_pid, 'crear',
          format('Pedida desde el portal · %s a %s · %s días · pendiente · períodos %s%s',
                 p_inicio, p_fin, public.vac_num(v_dias), coalesce(v_dist, '—'),
                 case when v_adel > 0 then ' · ADELANTO de ' || public.vac_num(v_adel) || ' días' else '' end),
          v_email);
  return v_id;
end $$;

revoke all on function public.portal_calendario(date,date) from public, anon;
revoke all on function public.portal_mis_datos() from public, anon;
revoke all on function public.portal_solicitar(date,date,text) from public, anon;
grant execute on function public.portal_calendario(date,date) to authenticated;
grant execute on function public.portal_mis_datos() to authenticated;
grant execute on function public.portal_solicitar(date,date,text) to authenticated;
