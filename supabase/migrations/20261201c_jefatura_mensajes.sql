-- ═══════════════════════════════════════════════════════════════════════════
-- "SEBASTIÁN" → "LA JEFATURA" EN LOS MENSAJES DEL PORTAL (pedido de Seba, 01-12-2026)
--
-- Las funciones del portal devolvían mensajes como "Habla con Sebastián.".
-- Ahora dicen "Habla con la jefatura.", igual que el resto del portal y el POS.
-- Solo cambia el texto de los mensajes: se toma la definición actual de cada
-- función, se reemplaza el texto y se vuelve a crear (CREATE OR REPLACE
-- conserva dueño, permisos, SECURITY DEFINER y search_path). No toca datos.
-- ═══════════════════════════════════════════════════════════════════════════

do $$
declare f record; v_def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and p.proname in ('portal_anular','portal_informar_recuperacion','portal_mis_datos','portal_pedir_permiso','portal_solicitar')
       and p.prosrc like '%Sebastián%'
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := replace(v_def, 'con Sebastián', 'con la jefatura');
    v_def := replace(v_def, 'Sebastián', 'la jefatura');
    execute v_def;
  end loop;
end $$;
