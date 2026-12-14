-- ============================================================================
-- MotoAtlas Studio v2.13.0 — Imagens de Capa das Etapas (Stage Covers)
-- Executa no SQL Editor do Supabase caso a tabela stages tenha sido criada
-- antes da inclusão da coluna hero_photo_url.
-- ============================================================================

ALTER TABLE public.stages
  ADD COLUMN IF NOT EXISTS hero_photo_url text;
