-- MotoAtlas Studio v8.8.0:
-- 1) Suporte a Horarios de Paragem, Circuito Pedonal e Flag de Passagem Obrigatoria na Rota (is_via_point)
-- 2) Remove restricao antiga de waypoint_type para permitir categorias personalizadas

ALTER TABLE public.route_waypoints
  ADD COLUMN IF NOT EXISTS arrival_time text,
  ADD COLUMN IF NOT EXISTS departure_time text,
  ADD COLUMN IF NOT EXISTS sub_itinerary jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_via_point boolean DEFAULT false;

ALTER TABLE public.route_waypoints
  DROP CONSTRAINT IF EXISTS route_waypoints_waypoint_type_check;
