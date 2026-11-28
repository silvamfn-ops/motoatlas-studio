-- MotoAtlas Studio v8.7.0:
-- 1) Suporte a Horarios de Paragem e Circuito Pedonal (Hub + Roteiro a Pe)
-- 2) Remove restricao antiga de waypoint_type para permitir categorias personalizadas

ALTER TABLE public.route_waypoints
  ADD COLUMN IF NOT EXISTS arrival_time text,
  ADD COLUMN IF NOT EXISTS departure_time text,
  ADD COLUMN IF NOT EXISTS sub_itinerary jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public.route_waypoints
  DROP CONSTRAINT IF EXISTS route_waypoints_waypoint_type_check;
