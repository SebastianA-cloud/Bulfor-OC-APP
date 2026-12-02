-- ═══════════════════════════════════════════════════════════════════════════
-- CONFIRMACIONES DE VACACIONES FIRMADAS (pedido de Seba, 02-12-2026)
--
-- La oficina sube el comprobante RE-AD-28 ya firmado (PDF o foto) y el
-- trabajador lo ve en su portal. Mientras unas vacaciones aprobadas ya
-- terminaron y no tienen su confirmación subida, la oficina ve un aviso.
--
--  1. Tabla `vacaciones_confirmaciones`: una fila por documento firmado. Puede
--     ir ligada a una solicitud de la app o no (vacaciones de 2026 anteriores a
--     la app, que solo están como días usados en los períodos).
--  2. Carpeta privada `vacaciones-confirmaciones` en storage. Cada archivo va
--     en una subcarpeta con el id del trabajador: así la regla de acceso sabe
--     de quién es sin consultar la tabla.
--  3. El trabajador SOLO puede leer los archivos de su propia subcarpeta. Para
--     eso se afina la política restrictiva `sin_trabajadores` de storage: sigue
--     bloqueando todo lo demás (y toda escritura) a las cuentas del portal.
--  4. Función `portal_mis_confirmaciones()`: la lista del trabajador conectado.
--  5. El historial automático (rrhh_auditar) también anota estas subidas.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Tabla ─────────────────────────────────────────────────────────────────
create table if not exists public.vacaciones_confirmaciones (
  id             bigint generated always as identity primary key,
  personal_id    bigint not null references public.personal(id) on delete restrict,
  solicitud_id   bigint unique references public.vacaciones_solicitudes(id) on delete set null,
  fecha_inicio   date not null,
  fecha_fin      date not null,
  dias_habiles   numeric,
  archivo        text not null unique,      -- ruta dentro de la carpeta: <personal_id>/<nombre>
  nombre_archivo text,
  observacion    text,
  creado_por     text,
  actualizado_por text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint vacaciones_confirmaciones_fechas check (fecha_fin >= fecha_inicio),
  constraint vacaciones_confirmaciones_carpeta check (split_part(archivo, '/', 1) = personal_id::text)
);
create index if not exists vacaciones_confirmaciones_personal on public.vacaciones_confirmaciones (personal_id, fecha_inicio desc);

alter table public.vacaciones_confirmaciones enable row level security;
drop policy if exists leer_autenticados on public.vacaciones_confirmaciones;
drop policy if exists escribir_editores on public.vacaciones_confirmaciones;
drop policy if exists actualizar_editores on public.vacaciones_confirmaciones;
drop policy if exists eliminar_editores on public.vacaciones_confirmaciones;
drop policy if exists sin_trabajadores on public.vacaciones_confirmaciones;
create policy leer_autenticados on public.vacaciones_confirmaciones for select to authenticated using (true);
create policy escribir_editores on public.vacaciones_confirmaciones for insert to authenticated
  with check ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor');
create policy actualizar_editores on public.vacaciones_confirmaciones for update to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor')
  with check ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor');
create policy eliminar_editores on public.vacaciones_confirmaciones for delete to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor');
-- Bloquea a las cuentas del portal (regla de CLAUDE.md): leen solo por la función.
create policy sin_trabajadores on public.vacaciones_confirmaciones as restrictive for all to authenticated
  using (not (select public.es_trabajador()))
  with check (not (select public.es_trabajador()));

-- 2. Carpeta privada para los archivos (PDF o foto, hasta 10 MB) ───────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vacaciones-confirmaciones', 'vacaciones-confirmaciones', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists vac_conf_leer_oficina on storage.objects;
drop policy if exists vac_conf_subir_editores on storage.objects;
drop policy if exists vac_conf_borrar_editores on storage.objects;
drop policy if exists vac_conf_leer_propias on storage.objects;
create policy vac_conf_leer_oficina on storage.objects for select to authenticated
  using (bucket_id = 'vacaciones-confirmaciones' and not (select public.es_trabajador()));
create policy vac_conf_subir_editores on storage.objects for insert to authenticated
  with check (bucket_id = 'vacaciones-confirmaciones' and (auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor');
create policy vac_conf_borrar_editores on storage.objects for delete to authenticated
  using (bucket_id = 'vacaciones-confirmaciones' and (auth.jwt() -> 'app_metadata' ->> 'rol') = 'editor');
-- El trabajador: solo los archivos de su subcarpeta.
create policy vac_conf_leer_propias on storage.objects for select to authenticated
  using (bucket_id = 'vacaciones-confirmaciones'
         and (storage.foldername(name))[1] = (select public.portal_mi_ficha())::text);

-- 3. La restrictiva de storage deja pasar SOLO esa lectura ───────────────────
drop policy if exists sin_trabajadores on storage.objects;
create policy sin_trabajadores on storage.objects as restrictive for all to authenticated
  using (not (select public.es_trabajador())
         or (bucket_id = 'vacaciones-confirmaciones'
             and (storage.foldername(name))[1] = (select public.portal_mi_ficha())::text))
  with check (not (select public.es_trabajador()));

-- 4. Lista del trabajador conectado ──────────────────────────────────────────
create or replace function public.portal_mis_confirmaciones()
returns table (id bigint, solicitud_id bigint, fecha_inicio date, fecha_fin date, dias_habiles numeric,
               archivo text, nombre_archivo text, subido date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_pid bigint := public.portal_mi_ficha();
begin
  if v_pid is null then raise exception 'Tu cuenta no está vinculada a una ficha de trabajador activa. Habla con la jefatura.'; end if;
  return query
    select c.id, c.solicitud_id, c.fecha_inicio, c.fecha_fin, c.dias_habiles, c.archivo, c.nombre_archivo,
           (c.created_at at time zone 'America/Santiago')::date
      from public.vacaciones_confirmaciones c
     where c.personal_id = v_pid
     order by c.fecha_inicio desc;
end $$;
revoke all on function public.portal_mis_confirmaciones() from public, anon;
grant execute on function public.portal_mis_confirmaciones() to authenticated;

-- 5. Historial automático ────────────────────────────────────────────────────
alter table public.vacaciones_bitacora drop constraint if exists vacaciones_bitacora_entidad_check;
alter table public.vacaciones_bitacora add constraint vacaciones_bitacora_entidad_check
  check (entidad = any (array['personal','periodo','solicitud','distribucion','ausencia','permiso','recuperacion','confirmacion']));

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
                              when 'permisos_recuperaciones' then 'recuperacion'
                              when 'vacaciones_confirmaciones' then 'confirmacion' else 'personal' end;
  v_fila := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_ant  := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;

  -- Resumen legible del registro.
  v_det := case v_ent
    when 'ausencia' then format('%s · %s a %s', initcap(v_fila->>'tipo'), v_fila->>'fecha_inicio', v_fila->>'fecha_fin')
    when 'permiso' then format('Permiso %s · %s h · %s · %s', v_fila->>'fecha', v_fila->>'horas',
                               case v_fila->>'modalidad' when 'recuperar' then 'a recuperar' else 'a descontar de la remuneración' end, v_fila->>'estado')
    when 'recuperacion' then format('Recuperación %s · %s h · %s', v_fila->>'fecha', v_fila->>'horas', v_fila->>'estado')
    when 'confirmacion' then format('Confirmación de vacaciones firmada · %s a %s · %s', v_fila->>'fecha_inicio', v_fila->>'fecha_fin', coalesce(v_fila->>'nombre_archivo', 'archivo'))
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

drop trigger if exists rrhh_auditar on public.vacaciones_confirmaciones;
create trigger rrhh_auditar after insert or update or delete on public.vacaciones_confirmaciones
  for each row execute function public.rrhh_auditar();
