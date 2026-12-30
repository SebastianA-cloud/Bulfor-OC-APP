-- Competencia en licitaciones: guardar también las licitaciones de los
-- competidores donde Bulfor no participó (pedido de Seba, 30-12-2026).
-- Solo agrega columnas (no modifica ni borra datos). Las filas actuales son
-- todas de productos donde ofertó Bulfor, por eso con_bulfor parte en true.

alter table public.lic_lineas
  add column if not exists con_bulfor boolean not null default true,
  add column if not exists n_ofertas integer,          -- empresas que ofertaron
  add column if not exists ganadores text,             -- nombres, separados por " / "
  add column if not exists ruts_ganadores text,        -- RUT, separados por coma
  add column if not exists precio_ganador numeric,     -- precio ganador más bajo
  add column if not exists precio_minimo numeric;      -- precio más bajo ofertado (aceptadas)

alter table public.lic_ofertas
  add column if not exists con_bulfor boolean not null default true;

-- La pestaña "Licitaciones de la competencia" busca por empresa.
create index if not exists lic_ofertas_rut_idx on public.lic_ofertas (rut_proveedor);
create index if not exists lic_lineas_con_bulfor_idx on public.lic_lineas (con_bulfor);
create index if not exists lic_ofertas_con_bulfor_idx on public.lic_ofertas (con_bulfor);
