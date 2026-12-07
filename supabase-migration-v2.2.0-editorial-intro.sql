-- ============================================================================
-- MotoAtlas Studio v2.2.0 — Migração Editorial (Textos Introdutórios)
-- Prepara a base de dados para Roteiros Impressos/PDF e MotoAtlas Tour.
-- Seguro para executar em bases de dados já existentes (não apaga dados).
-- ============================================================================

-- 1. Texto introdutório e subtítulo/lema da Viagem (tabela trips)
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS tagline text,
  ADD COLUMN IF NOT EXISTS intro_narrative text;

-- 2. Texto introdutório / crónica de cada Dia/Etapa (tabela stages)
ALTER TABLE public.stages
  ADD COLUMN IF NOT EXISTS lead_summary text,
  ADD COLUMN IF NOT EXISTS editorial_narrative text,
  ADD COLUMN IF NOT EXISTS quote_of_the_day text;
