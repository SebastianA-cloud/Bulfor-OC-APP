-- ═══════════════════════════════════════════════════════════════════════════
-- RR.HH. — CUMPLIMIENTO LEGAL (pedido de Seba, 01-12-2026)
--
-- 1. No se puede borrar un trabajador que tiene historial (vacaciones,
--    períodos, permisos, recuperaciones o licencias): esos registros deben
--    conservarse durante la relación laboral y 5 años después. Se marca
--    Inactivo en vez de eliminar.
-- 2. Historial de cambios (vacaciones_bitacora) también para licencias,
--    permisos por horas y recuperaciones, y para la ficha del trabajador:
--    un trigger anota quién crea, cambia o borra cada registro y cuándo.
--    Las funciones del portal ya no escriben a mano en la bitácora (lo hace
--    el trigger), para no duplicar.
-- 3. La bitácora pasa a ser de solo agregar: nadie puede editar ni borrar
--    filas (solo se permite que personal_id quede vacío si se borra un
--    trabajador sin historial).
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Trabajadores con historial no se borran ────────────────────────────
create or replace function public.rrhh_proteger_personal()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.vacaciones_solicitudes where personal_id = old.id)
     or exists (select 1 from public.vacaciones_periodos where personal_id = old.id)
     or exists (select 1 from public.permisos_horas where personal_id = old.id)
     or exists (select 1 from public.permisos_recuperaciones where personal_id = old.id)
     or exists (select 1 from public.personal_ausencias where personal_id = old.id) then
    raise exception '% tiene historial de vacaciones, permisos o licencias, que la ley obliga a conservar. Márcalo como Inactivo en vez de eliminarlo.', old.nombre;
  end if;
  return old;
end $$;
drop trigger if exists personal_proteger_historial on public.personal;
create trigger personal_proteger_historial before delete on public.personal
  for each row execute function public.rrhh_proteger_personal();

-- ─── 2. Historial automático ───────────────────────────────────────────────
-- Corre con permisos de dueño para poder escribir en la bitácora sea quien
-- sea el que hizo el cambio (oficina o portal).
create or replace function public.rrhh_auditar()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_usuario text := coalesce(auth.jwt() ->> 'email',
                             case when tg_op = 'DELETE' then null else to_jsonb(new) ->> 'actualizado_por' end,
                             case when tg_op = 'DELETE' then to_jsonb(old) ->> 'actualizado_por' else null end,
                             'sistema');
  v_ent text; v_fila jsonb; v_ant jsonb; v_det text; v_acc text; v_campo text; v_va text; v_vn text; k text;
begin
  v_ent := case tg_table_name when 'personal_ausencias' then 'ausencia' when 'permisos_horas' then 'permiso'
                              when 'permisos_recuperaciones' then 'recuperacion' else 'personal' end;
  v_fila := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_ant  := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;

  -- Resumen legible del registro.
  v_det := case v_ent
    when 'ausencia' then format('%s · %s a %s', initcap(v_fila->>'tipo'), v_fila->>'fecha_inicio', v_fila->>'fecha_fin')
    when 'permiso' then format('Permiso %s · %s h · %s · %s', v_fila->>'fecha', v_fila->>'horas',
                               case v_fila->>'modalidad' when 'recuperar' then 'a recuperar' else 'a descontar de la remuneración' end, v_fila->>'estado')
    when 'recuperacion' then format('Recuperación %s · %s h · %s', v_fila->>'fecha', v_fila->>'horas', v_fila->>'estado')
    else format('Ficha de %s', v_fila->>'nombre') end;
  if (v_fila->>'origen') = 'portal' and tg_op = 'INSERT' then v_det := v_det || ' · desde el portal'; end if;
  if coalesce(v_fila->>'respuesta', '') <> '' and tg_op = 'UPDATE' then v_det := v_det || ' · respuesta: ' || (v_fila->>'respuesta'); end if;

  if tg_op = 'INSERT' then
    v_acc := 'crear';
  elsif tg_op = 'DELETE' then
    v_acc := 'borrar';
  else
    -- Qué cambió (sin contar las columnas de control).
    for k in select key from jsonb_each(v_fila)
              where key not in ('updated_at','actualizado_por','created_at','user_id')
                and (v_fila->key) is distinct from (v_ant->key) loop
      if v_campo is null then v_campo := k; v_va := v_ant->>k; v_vn := v_fila->>k;
      else v_campo := v_campo || ', ' || k; v_va := null; v_vn := null; end if;
    end loop;
    if v_campo is null then return new; end if;            -- nada relevante cambió
    v_acc := case when v_campo = 'estado' then 'estado' else 'editar' end;
  end if;

  insert into public.vacaciones_bitacora (entidad, entidad_id, personal_id, accion, campo, valor_anterior, valor_nuevo, detalle, usuario)
  values (v_ent, (v_fila->>'id')::bigint,
          case when v_ent = 'personal' then (case when tg_op = 'DELETE' then null else (v_fila->>'id')::bigint end)
               else (v_fila->>'personal_id')::bigint end,
          v_acc, v_campo, v_va, v_vn, v_det, v_usuario);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.rrhh_auditar() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['personal_ausencias','permisos_horas','permisos_recuperaciones','personal'] loop
    execute format('drop trigger if exists rrhh_auditar on public.%I', t);
    execute format('create trigger rrhh_auditar after insert or update or delete on public.%I for each row execute function public.rrhh_auditar()', t);
  end loop;
end $$;

-- Las funciones del portal ya no escriben a mano en la bitácora.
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
end $$;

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
  return v_id;
end $$;

create or replace function public.portal_anular_recuperacion(p_id bigint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid bigint := public.portal_mi_ficha();
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa.'; end if;
  delete from public.permisos_recuperaciones where id = p_id and personal_id = v_pid and estado = 'informada';
  if not found then raise exception 'Solo puedes quitar recuperaciones que aún no estén confirmadas.'; end if;
end $$;

-- ─── 3. Bitácora de solo agregar ───────────────────────────────────────────
drop policy if exists actualizar_editores on public.vacaciones_bitacora;
drop policy if exists eliminar_editores on public.vacaciones_bitacora;

create or replace function public.rrhh_bitacora_inalterable()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- Única excepción: al borrar un trabajador sin historial, la llave queda vacía.
  if tg_op = 'UPDATE' and new.personal_id is null
     and (to_jsonb(new) - 'personal_id') = (to_jsonb(old) - 'personal_id') then
    return new;
  end if;
  raise exception 'El historial de cambios no se puede modificar ni borrar.';
end $$;
drop trigger if exists bitacora_inalterable on public.vacaciones_bitacora;
create trigger bitacora_inalterable before update or delete on public.vacaciones_bitacora
  for each row execute function public.rrhh_bitacora_inalterable();
