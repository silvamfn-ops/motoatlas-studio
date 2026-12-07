-- ============================================================================
-- MotoAtlas Studio — Schema Completo de Instalação de Raiz (Greenfield)
-- Executar uma única vez no SQL Editor de um novo projeto Supabase.
-- ============================================================================

-- Extensões necessárias
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. TABELA DE VIAGENS (trips)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  trip_type text NOT NULL DEFAULT 'motorcycle',
  status text NOT NULL DEFAULT 'planning',
  start_date date,
  end_date date,
  tagline text,
  intro_narrative text,
  editorial_config jsonb DEFAULT '{
    "theme_palette": "caminhos_do_sul",
    "climate_guide": {},
    "emergency_contacts": [],
    "useful_info": {}
  }'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trips_user_id ON public.trips(user_id);

-- ----------------------------------------------------------------------------
-- 2. TABELA DE PONTOS DE INTERESSE / FICHAS CULTURAIS (pois)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pois (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  name text NOT NULL,
  city text NOT NULL,
  category text NOT NULL DEFAULT 'monument',
  scheduled_time text,
  location_details text,
  classification text,
  construction_period text,
  dimensions_specs text,
  architectural_styles text,
  curiosities text,
  visitor_tips text,
  latitude double precision,
  longitude double precision,
  tagline text,
  architectural_highlights jsonb DEFAULT '[]'::jsonb,
  annual_visitors text,
  recommended_slot text,
  photo_tip text,
  closing_quote text,
  hero_photo_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pois_trip_id ON public.pois(trip_id);

-- ----------------------------------------------------------------------------
-- 3. TABELA DE ETAPAS / DIAS DE ROTA (stages)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  day_number integer NOT NULL DEFAULT 1,
  stage_date date,
  title text NOT NULL,
  origin_name text,
  destination_name text,
  estimated_distance_km numeric(10, 2) DEFAULT 0,
  estimated_duration_minutes integer DEFAULT 0,
  route_geometry jsonb,
  base_route_geometry jsonb,
  traffic_zbe_alerts text,
  via_summary text,
  road_type text,
  difficulty_rating integer CHECK (difficulty_rating BETWEEN 1 AND 5),
  lead_summary text,
  editorial_narrative text,
  quote_of_the_day text,
  hero_photo_url text,
  day_diary_summary jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stages_trip_id ON public.stages(trip_id);

-- ----------------------------------------------------------------------------
-- 4. TABELA DE WAYPOINTS / PARAGENS DE ROTA (route_waypoints)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.route_waypoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id uuid NOT NULL REFERENCES public.stages(id) ON DELETE CASCADE,
  poi_id uuid REFERENCES public.pois(id) ON DELETE SET NULL,
  order_index integer NOT NULL DEFAULT 1,
  name text NOT NULL,
  waypoint_type text NOT NULL DEFAULT 'meeting_point',
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  km_from_start numeric(10, 2) DEFAULT 0,
  arrival_time text,
  departure_time text,
  stop_duration_minutes integer DEFAULT 0,
  is_via_point boolean NOT NULL DEFAULT false,
  priority text DEFAULT 'normal' CHECK (priority IN ('mandatory', 'highlight', 'optional', 'normal')),
  tz_mode text DEFAULT 'auto',
  manual_tz_offset_minutes integer DEFAULT 0,
  sub_itinerary jsonb DEFAULT '[]'::jsonb,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_route_waypoints_stage_id ON public.route_waypoints(stage_id);

-- ----------------------------------------------------------------------------
-- 5. TABELA DO COFRE DE DOCUMENTOS E BILHETES (vault_documents)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vault_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  poi_id uuid REFERENCES public.pois(id) ON DELETE SET NULL,
  title text NOT NULL,
  doc_type text NOT NULL DEFAULT 'ticket',
  storage_path text,
  file_mime_type text,
  qr_code_payload text,
  valid_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vault_documents_trip_id ON public.vault_documents(trip_id);

-- ----------------------------------------------------------------------------
-- 6. TABELA DE ALOJAMENTOS / ESTADIAS (accommodations)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.accommodations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text,
  check_in_date date,
  check_out_date date,
  booking_reference text,
  has_private_parking boolean NOT NULL DEFAULT true,
  parking_notes text,
  total_cost numeric(10, 2),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_accommodations_trip_id ON public.accommodations(trip_id);

-- ----------------------------------------------------------------------------
-- 7. TABELA DA COMITIVA E VIAJANTES (trip_travelers)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trip_travelers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  nickname text,
  gender text,
  birth_date date,
  nationality text DEFAULT 'Portuguesa',
  doc_type text DEFAULT 'CC',
  doc_number text,
  phone text,
  email text,
  role text NOT NULL DEFAULT 'rider' CHECK (role IN ('rider', 'passenger')),
  bike_model text,
  bike_plate text,
  paired_rider_id uuid REFERENCES public.trip_travelers(id) ON DELETE SET NULL,
  dietary_notes text,
  emergency_contact_name text,
  emergency_contact_phone text,
  blood_type text,
  medical_notes text,
  insurance_policy text,
  road_access boolean NOT NULL DEFAULT true,
  tour_access boolean NOT NULL DEFAULT true,
  invite_status text NOT NULL DEFAULT 'pending' CHECK (invite_status IN ('pending', 'invited', 'accepted')),
  invited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trip_travelers_trip_id ON public.trip_travelers(trip_id);
CREATE INDEX IF NOT EXISTS idx_trip_travelers_email ON public.trip_travelers(email);

-- ----------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (RLS) E POLÍTICAS DE ACESSO
-- ----------------------------------------------------------------------------
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pois ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.route_waypoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accommodations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_travelers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users manage trips" ON public.trips;
CREATE POLICY "Authenticated users manage trips"
  ON public.trips FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users manage pois" ON public.pois;
CREATE POLICY "Authenticated users manage pois"
  ON public.pois FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users manage stages" ON public.stages;
CREATE POLICY "Authenticated users manage stages"
  ON public.stages FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users manage route_waypoints" ON public.route_waypoints;
CREATE POLICY "Authenticated users manage route_waypoints"
  ON public.route_waypoints FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users manage vault_documents" ON public.vault_documents;
CREATE POLICY "Authenticated users manage vault_documents"
  ON public.vault_documents FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users manage accommodations" ON public.accommodations;
CREATE POLICY "Authenticated users manage accommodations"
  ON public.accommodations FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users manage trip_travelers" ON public.trip_travelers;
CREATE POLICY "Authenticated users manage trip_travelers"
  ON public.trip_travelers FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ----------------------------------------------------------------------------
-- 9. BUCKET DE STORAGE PARA O COFRE DE BILHETES (mototour-vault)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('mototour-vault', 'mototour-vault', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Authenticated users upload vault files" ON storage.objects;
CREATE POLICY "Authenticated users upload vault files"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'mototour-vault');

DROP POLICY IF EXISTS "Authenticated users read vault files" ON storage.objects;
CREATE POLICY "Authenticated users read vault files"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'mototour-vault');

DROP POLICY IF EXISTS "Authenticated users update vault files" ON storage.objects;
CREATE POLICY "Authenticated users update vault files"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'mototour-vault');

DROP POLICY IF EXISTS "Authenticated users delete vault files" ON storage.objects;
CREATE POLICY "Authenticated users delete vault files"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'mototour-vault');

-- ----------------------------------------------------------------------------
-- 10. PRIVILÉGIOS DE ESQUEMA E TABELAS (Evita erro "permission denied")
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
