-- MotoAtlas Studio v8.5.0: Suporte a Horarios de Paragem e Circuito Pedonal (Hub + Roteiro a Pe)
-- Executa este script uma unica vez no SQL Editor do teu projeto Supabase:

ALTER TABLE public.route_waypoints
  ADD COLUMN IF NOT EXISTS arrival_time text,
  ADD COLUMN IF NOT EXISTS departure_time text,
  ADD COLUMN IF NOT EXISTS sub_itinerary jsonb DEFAULT '[]'::jsonb;
