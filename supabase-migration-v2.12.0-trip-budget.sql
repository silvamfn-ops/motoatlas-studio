-- ============================================================================
-- MotoAtlas Studio v2.12.0 — Migração do Módulo de Orçamento da Viagem
-- Seguro para executar em bases de dados já existentes (idempotente).
-- ============================================================================

DO $$ BEGIN
    CREATE TYPE budget_category AS ENUM (
      'fuel',
      'accommodation',
      'food',
      'tolls',
      'activities',
      'maintenance',
      'other'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE expense_split_type AS ENUM (
      'per_rider',
      'per_person',
      'shared_group'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS public.trip_budget_settings (
  trip_id UUID PRIMARY KEY REFERENCES public.trips(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'EUR',
  avg_consumption_l100km NUMERIC(4,2) NOT NULL DEFAULT 5.50,
  fuel_price_per_liter NUMERIC(5,3) NOT NULL DEFAULT 1.750,
  fuel_safety_margin_pct INTEGER NOT NULL DEFAULT 10,
  default_daily_food NUMERIC(8,2) NOT NULL DEFAULT 35.00,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trip_budget_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES public.stages(id) ON DELETE SET NULL,
  accommodation_id UUID REFERENCES public.accommodations(id) ON DELETE CASCADE,
  category budget_category NOT NULL,
  title TEXT NOT NULL,
  planned_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  actual_amount NUMERIC(10,2),
  split_type expense_split_type NOT NULL DEFAULT 'per_rider',
  paid_by_traveler_id UUID REFERENCES public.trip_travelers(id) ON DELETE SET NULL,
  is_auto_calculated BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_budget_items_trip_id ON public.trip_budget_items(trip_id);
CREATE INDEX IF NOT EXISTS idx_budget_items_stage_id ON public.trip_budget_items(stage_id);
CREATE INDEX IF NOT EXISTS idx_budget_items_accommodation_id ON public.trip_budget_items(accommodation_id);

CREATE OR REPLACE FUNCTION public.set_budget_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_budget_settings_updated_at ON public.trip_budget_settings;
CREATE TRIGGER trg_budget_settings_updated_at
  BEFORE UPDATE ON public.trip_budget_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_budget_updated_at();

DROP TRIGGER IF EXISTS trg_budget_items_updated_at ON public.trip_budget_items;
CREATE TRIGGER trg_budget_items_updated_at
  BEFORE UPDATE ON public.trip_budget_items
  FOR EACH ROW EXECUTE FUNCTION public.set_budget_updated_at();

ALTER TABLE public.trip_budget_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_budget_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Acesso settings orçamento" ON public.trip_budget_settings;
CREATE POLICY "Acesso settings orçamento"
ON public.trip_budget_settings
FOR ALL
USING (
  EXISTS (
    SELECT 1 FROM public.trips
    WHERE trips.id = trip_budget_settings.trip_id
    AND (
      trips.user_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.trip_travelers
        WHERE trip_travelers.trip_id = trips.id
        AND trip_travelers.user_id = auth.uid()
      )
    )
  )
);

DROP POLICY IF EXISTS "Acesso itens orçamento" ON public.trip_budget_items;
CREATE POLICY "Acesso itens orçamento"
ON public.trip_budget_items
FOR ALL
USING (
  EXISTS (
    SELECT 1 FROM public.trips
    WHERE trips.id = trip_budget_items.trip_id
    AND (
      trips.user_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.trip_travelers
        WHERE trip_travelers.trip_id = trips.id
        AND trip_travelers.user_id = auth.uid()
      )
    )
  )
);
