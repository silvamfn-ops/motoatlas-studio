-- MotoAtlas Studio v8.9.0:
-- 1) Guarda o tracado base original separado na tabela stages (base_route_geometry)
--    para que qualquer alteracao posterior de pontos obrigatorios seja 100% reversivel.
-- 2) Garante colunas de horarios, roteiro a pe, is_via_point e categorias personalizadas.

ALTER TABLE public.stages
  ADD COLUMN IF NOT EXISTS base_route_geometry jsonb;

UPDATE public.stages
  SET base_route_geometry = route_geometry
  WHERE base_route_geometry IS NULL AND route_geometry IS NOT NULL;

ALTER TABLE public.route_waypoints
  ADD COLUMN IF NOT EXISTS arrival_time text,
  ADD COLUMN IF NOT EXISTS departure_time text,
  ADD COLUMN IF NOT EXISTS sub_itinerary jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_via_point boolean DEFAULT false;

ALTER TABLE public.route_waypoints
  DROP CONSTRAINT IF EXISTS route_waypoints_waypoint_type_check;
