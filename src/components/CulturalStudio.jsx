import React, { useState, useEffect, useRef } from 'react';
import { getSupabaseClient } from '../lib/supabase';

const EMPTY_FORM = {
  id: null,
  name: '',
  city: '',
  category: 'monument',
  scheduled_time: '',
  location_details: '',
  classification: '',
  construction_period: '',
  dimensions_specs: '',
  architectural_styles: '',
  curiosities: '',
  visitor_tips: '',
  hero_photo_url: '',
  latitude: null,
  longitude: null,
};

function escapeHtmlForPrint(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTextWithBreaks(str) {
  return escapeHtmlForPrint(String(str ?? '').trim()).replace(/\n/g, '<br/>');
}

/**
 * Pesquisa foto real e livre de direitos do monumento na Wikimedia Commons / Wikipedia
 * (utilizada automaticamente no preenchimento por IA caso a Edge Function não devolva foto).
 */
async function fetchMonumentPhotoFromWikimedia(poiName, city, lat, lon) {
  const cleanName = String(poiName || '').trim();
  const cleanCity = String(city || '').trim();
  if (!cleanName) return '';

  const searchQueries = [
    cleanCity ? `${cleanName} ${cleanCity}` : cleanName,
    cleanName,
  ];

  // 1. Tentar Wikipedia (ES, PT, EN) pelo título / pesquisa textual com pageimages
  for (const lang of ['es', 'pt', 'en']) {
    for (const q of searchQueries) {
      try {
        const apiUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
          q
        )}&gsrlimit=3&prop=pageimages&piprop=thumbnail&pithumbsize=1000&format=json&origin=*`;
        const res = await fetch(apiUrl);
        if (!res.ok) continue;
        const json = await res.json();
        const pages = Object.values(json?.query?.pages || {}).sort(
          (a, b) => (a.index || 99) - (b.index || 99)
        );
        for (const p of pages) {
          const src = p?.thumbnail?.source;
          if (
            src &&
            !/flag|coat_of_arms|escudo|bandera|map|mapa|icon|logo|commons-logo/i.test(src)
          ) {
            return src;
          }
        }
      } catch {
        // continuar fallback
      }
    }
  }

  // 2. Fallback: Wikimedia Commons (namespace 6 = File)
  for (const q of searchQueries) {
    try {
      const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        q
      )}&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url&iiurlwidth=1000&format=json&origin=*`;
      const res = await fetch(commonsUrl);
      if (!res.ok) continue;
      const json = await res.json();
      const pages = Object.values(json?.query?.pages || {}).sort(
        (a, b) => (a.index || 99) - (b.index || 99)
      );
      for (const p of pages) {
        const info = p?.imageinfo?.[0];
        const url = info?.thumburl || info?.url;
        if (
          url &&
          /\.(jpe?g|png|webp)(\?|$)/i.test(url) &&
          !/flag|coat_of_arms|escudo|bandera|map|mapa|plan|planta|icon|logo/i.test(url)
        ) {
          return url;
        }
      }
    } catch {
      // continuar fallback
    }
  }

  // 3. Fallback geográfico por coordenadas GPS (se disponíveis)
  if (typeof lat === 'number' && typeof lon === 'number' && !isNaN(lat) && !isNaN(lon)) {
    for (const lang of ['es', 'pt', 'en']) {
      try {
        const geoUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lon}&ggsradius=1000&ggslimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=1000&format=json&origin=*`;
        const res = await fetch(geoUrl);
        if (!res.ok) continue;
        const json = await res.json();
        const pages = Object.values(json?.query?.pages || {});
        for (const p of pages) {
          const src = p?.thumbnail?.source;
          if (
            src &&
            !/flag|coat_of_arms|escudo|bandera|map|mapa|icon|logo/i.test(src)
          ) {
            return src;
          }
        }
      } catch {
        // ignorar
      }
    }
  }

  return '';
}

export default function CulturalStudio({ tripId, tripTitle = '', onDataChanged }) {
  const supabase = getSupabaseClient();
  const [loadingAI, setLoadingAI] = useState(false);
  const [searchingPhoto, setSearchingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedPois, setSavedPois] = useState([]);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [photoLoadError, setPhotoLoadError] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (tripId) {
      loadPois();
      setForm({ ...EMPTY_FORM });
      setPhotoLoadError(false);
    }
  }, [tripId]);

  async function loadPois() {
    const { data } = await supabase
      .from('pois')
      .select('*')
      .eq('trip_id', tripId)
      .order('created_at', { ascending: false });
    setSavedPois(data || []);
  }

  async function handleAI() {
    if (!form.name || !form.city) return alert('Indica o nome do monumento e a cidade.');
    setLoadingAI(true);
    setPhotoLoadError(false);
    try {
      const { data, error } = await supabase.functions.invoke('generate-poi-sheet', {
        body: { poiName: form.name, city: form.city, category: form.category },
      });
      if (error) throw error;

      let resolvedPhoto = (data?.hero_photo_url || '').trim();
      if (!resolvedPhoto) {
        resolvedPhoto = await fetchMonumentPhotoFromWikimedia(
          form.name,
          form.city,
          typeof data?.latitude === 'number' ? data.latitude : form.latitude,
          typeof data?.longitude === 'number' ? data.longitude : form.longitude
        );
      }

      setForm((prev) => ({
        ...prev,
        ...data,
        hero_photo_url: resolvedPhoto || prev.hero_photo_url || '',
      }));
    } catch (err) {
      alert('Erro IA: ' + err.message);
    } finally {
      setLoadingAI(false);
    }
  }

  async function handleRefreshPhoto() {
    if (!form.name) return alert('Indica primeiro o nome do monumento ou local.');
    setSearchingPhoto(true);
    setPhotoLoadError(false);
    try {
      const foundUrl = await fetchMonumentPhotoFromWikimedia(
        form.name,
        form.city,
        form.latitude,
        form.longitude
      );
      if (foundUrl) {
        setForm((prev) => ({ ...prev, hero_photo_url: foundUrl }));
      } else {
        alert('Não foi encontrada fotografia automática na Wikimedia para este local. Podes colar um URL ou carregar uma foto local.');
      }
    } finally {
      setSearchingPhoto(false);
    }
  }

  function handleLocalPhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1100;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        setPhotoLoadError(false);
        setForm((prev) => ({ ...prev, hero_photo_url: compressedDataUrl }));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        trip_id: tripId,
        name: form.name,
        city: form.city,
        category: form.category || 'monument',
        scheduled_time: form.scheduled_time || null,
        location_details: form.location_details || null,
        classification: form.classification || null,
        construction_period: form.construction_period || null,
        dimensions_specs: form.dimensions_specs || null,
        architectural_styles: form.architectural_styles || null,
        curiosities: form.curiosities || null,
        visitor_tips: form.visitor_tips || null,
        hero_photo_url: (form.hero_photo_url || '').trim() || null,
        latitude: typeof form.latitude === 'number' && !isNaN(form.latitude) ? form.latitude : null,
        longitude: typeof form.longitude === 'number' && !isNaN(form.longitude) ? form.longitude : null,
      };

      if (form.id) {
        const { error } = await supabase
          .from('pois')
          .update(payload)
          .eq('id', form.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('pois')
          .insert([payload]);
        if (error) throw error;
      }

      const wasEdit = Boolean(form.id);
      setForm({ ...EMPTY_FORM });
      setPhotoLoadError(false);
      loadPois();
      if (onDataChanged) onDataChanged();
      alert(wasEdit ? 'Ficha cultural atualizada com sucesso!' : 'Ficha cultural guardada no Supabase!');
    } catch (err) {
      alert('Erro ao guardar ficha: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  function handleEditPoi(poi) {
    setPhotoLoadError(false);
    setForm({
      id: poi.id,
      name: poi.name || '',
      city: poi.city || '',
      category: poi.category || 'monument',
      scheduled_time: poi.scheduled_time ? String(poi.scheduled_time).slice(0, 5) : '',
      location_details: poi.location_details || '',
      classification: poi.classification || '',
      construction_period: poi.construction_period || '',
      dimensions_specs: poi.dimensions_specs || '',
      architectural_styles: poi.architectural_styles || '',
      curiosities: poi.curiosities || '',
      visitor_tips: poi.visitor_tips || '',
      hero_photo_url: poi.hero_photo_url || '',
      latitude: typeof poi.latitude === 'number' ? poi.latitude : null,
      longitude: typeof poi.longitude === 'number' ? poi.longitude : null,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleDeletePoi(poi) {
    if (!confirm(`Remover "${poi.name}"?`)) return;
    await supabase.from('pois').delete().eq('id', poi.id);
    if (form.id === poi.id) {
      setForm({ ...EMPTY_FORM });
      setPhotoLoadError(false);
    }
    loadPois();
    if (onDataChanged) onDataChanged();
  }

  function handlePrintPoiPdf(poiData) {
    if (!poiData || !poiData.name) {
      alert('Preenche pelo menos o nome do monumento/local antes de imprimir a ficha em PDF.');
      return;
    }

    const hasPhoto = Boolean((poiData.hero_photo_url || '').trim());
    const hasCoords =
      typeof poiData.latitude === 'number' &&
      typeof poiData.longitude === 'number' &&
      !isNaN(poiData.latitude) &&
      !isNaN(poiData.longitude);

    const timeFormatted = poiData.scheduled_time ? String(poiData.scheduled_time).slice(0, 5) : '';

    const metaCards = [
      { label: 'Localização', value: poiData.location_details },
      { label: 'Classificação Patrimonial', value: poiData.classification },
      { label: 'Período de Construção', value: poiData.construction_period },
      { label: 'Estilos Arquitetónicos', value: poiData.architectural_styles },
    ].filter((m) => Boolean((m.value || '').trim()));

    const htmlDoc = `<!DOCTYPE html>
<html lang="pt-PT">
<head>
  <meta charset="UTF-8" />
  <title>Ficha Técnica Cultural — ${escapeHtmlForPrint(poiData.name)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 15mm 15mm 15mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 10.5pt;
      line-height: 1.48;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-toolbar {
      background: #1E466E;
      color: #fff;
      padding: 10px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
    }
    .print-toolbar button {
      background: #10b981;
      color: #fff;
      border: none;
      padding: 7px 14px;
      border-radius: 6px;
      font-weight: 700;
      cursor: pointer;
      font-size: 13px;
    }
    @media print {
      .print-toolbar { display: none !important; }
    }
    .page-wrap { max-width: 800px; margin: 0 auto; padding: 18px 22px; }
    @media print { .page-wrap { max-width: 100%; padding: 0; } }
    .hero {
      border-bottom: 2.5px solid #1E466E;
      padding-bottom: 11px;
      margin-bottom: 14px;
    }
    .brand-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9pt;
      color: #475569;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      font-weight: 700;
      margin-bottom: 4px;
    }
    h1 {
      font-size: 19pt;
      margin: 2px 0 4px 0;
      color: #0f172a;
      line-height: 1.18;
    }
    .subtitle-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 10.5pt;
      color: #1E466E;
      font-weight: 700;
    }
    .pill {
      display: inline-block;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1e3a8a;
      border-radius: 999px;
      padding: 2px 10px;
      font-size: 8.8pt;
      font-weight: 700;
    }
    .photo-frame {
      margin-bottom: 14px;
      border-radius: 10px;
      overflow: hidden;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      text-align: center;
    }
    .photo-frame img {
      width: 100%;
      max-height: 255px;
      object-fit: cover;
      display: block;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 9px;
      margin-bottom: 12px;
    }
    .meta-card {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 11px;
    }
    .meta-label {
      font-size: 8pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
      font-weight: 800;
      margin-bottom: 2px;
    }
    .meta-val {
      font-size: 10pt;
      color: #0f172a;
      font-weight: 600;
    }
    .specs-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 12px;
      margin-bottom: 12px;
    }
    .section-box {
      border: 1px solid #cbd5e1;
      border-left: 4px solid #1E466E;
      border-radius: 0 8px 8px 0;
      padding: 10px 13px;
      margin-bottom: 11px;
      background: #ffffff;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .section-box.tips {
      border-left-color: #059669;
      background: #f0fdf4;
      border-color: #bbf7d0;
    }
    .section-title {
      font-size: 9.2pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #1E466E;
      margin-bottom: 4px;
    }
    .section-box.tips .section-title {
      color: #047857;
    }
    .section-body {
      font-size: 10pt;
      color: #1e293b;
    }
    .footer-note {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      font-size: 8.5pt;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <span>📄 Ficha Técnica Cultural — <b>MotoAtlas Studio</b></span>
    <button onclick="window.print()">🖨️ Imprimir / Guardar PDF</button>
  </div>
  <div class="page-wrap">
    <div class="hero">
      <div class="brand-row">
        <span>🏛️ MotoAtlas Studio · Ficha Técnica Cultural</span>
        <span>${escapeHtmlForPrint(tripTitle || 'Guia Cultural de Viagem')}</span>
      </div>
      <h1>${escapeHtmlForPrint(poiData.name)}</h1>
      <div class="subtitle-row">
        ${poiData.city ? `<span>📍 ${escapeHtmlForPrint(poiData.city)}</span>` : ''}
        ${timeFormatted ? `<span class="pill">🕒 Visita prevista: ${escapeHtmlForPrint(timeFormatted)}</span>` : ''}
        ${hasCoords ? `<span class="pill">🧭 GPS: ${poiData.latitude.toFixed(5)}, ${poiData.longitude.toFixed(5)}</span>` : ''}
      </div>
    </div>

    ${
      hasPhoto
        ? `<div class="photo-frame">
            <img src="${escapeHtmlForPrint(poiData.hero_photo_url.trim())}" alt="${escapeHtmlForPrint(poiData.name)}" onerror="this.parentElement.style.display='none'" />
          </div>`
        : ''
    }

    ${
      metaCards.length > 0
        ? `<div class="meta-grid">
            ${metaCards
              .map(
                (m) => `<div class="meta-card">
                  <div class="meta-label">${escapeHtmlForPrint(m.label)}</div>
                  <div class="meta-val">${escapeHtmlForPrint(m.value)}</div>
                </div>`
              )
              .join('')}
          </div>`
        : ''
    }

    ${
      (poiData.dimensions_specs || '').trim()
        ? `<div class="specs-box">
            <div class="meta-label">📐 Dimensões &amp; Especificações Técnicas</div>
            <div class="meta-val">${formatTextWithBreaks(poiData.dimensions_specs)}</div>
          </div>`
        : ''
    }

    ${
      (poiData.curiosities || '').trim()
        ? `<div class="section-box">
            <div class="section-title">📜 História &amp; Curiosidades</div>
            <div class="section-body">${formatTextWithBreaks(poiData.curiosities)}</div>
          </div>`
        : ''
    }

    ${
      (poiData.visitor_tips || '').trim()
        ? `<div class="section-box tips">
            <div class="section-title">🧭 Dicas Práticas de Visita &amp; Estacionamento</div>
            <div class="section-body">${formatTextWithBreaks(poiData.visitor_tips)}</div>
          </div>`
        : ''
    }

    <div class="footer-note">
      <span>Gerado por MotoAtlas Studio · Guia Cultural</span>
      <span>Emitido em ${new Date().toLocaleDateString('pt-PT')}</span>
    </div>
  </div>
  <script>
    window.addEventListener('load', function () {
      setTimeout(function () { window.print(); }, 300);
    });
  </script>
</body>
</html>`;

    const printWin = window.open('', '_blank', 'width=920,height=860');
    if (!printWin) {
      alert('O navegador bloqueou a janela de impressão. Permite pop-ups para este site e tenta novamente.');
      return;
    }
    printWin.document.open();
    printWin.document.write(htmlDoc);
    printWin.document.close();
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSave} className="df-card p-5 space-y-4">
        <div
          className="flex flex-wrap justify-between items-center gap-2 border-b pb-3"
          style={{ borderColor: 'var(--line)' }}
        >
          <div>
            <h2 className="text-lg font-bold m-0">
              {form.id ? `🏛️ Editar Ficha Técnica: ${form.name}` : '🏛️ Nova Ficha Técnica Cultural'}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              Sincronizada com o guia offline MotoAtlas Tour
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {form.id && (
              <button
                type="button"
                onClick={() => {
                  setForm({ ...EMPTY_FORM });
                  setPhotoLoadError(false);
                }}
                className="df-input px-3 py-2 rounded-xl text-xs font-semibold"
              >
                + Nova Ficha
              </button>
            )}
            <button
              type="button"
              onClick={() => handlePrintPoiPdf(form)}
              disabled={!form.name}
              title="Imprimir / Guardar PDF desta ficha técnica"
              className="df-input px-3.5 py-2 rounded-xl text-sm font-semibold flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
            >
              <span>📄</span>
              <span>Imprimir PDF</span>
            </button>
            <button
              type="button"
              onClick={handleAI}
              disabled={loadingAI}
              className="px-4 py-2 rounded-xl text-sm font-semibold text-white shadow transition"
              style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
            >
              {loadingAI ? '⏳ A gerar ficha + foto...' : '✨ Preencher Ficha com IA'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            required
            placeholder="Monumento / Local *"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="df-input md:col-span-2 px-3 py-2 text-sm"
          />
          <input
            required
            placeholder="Cidade *"
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
          <input
            type="time"
            value={form.scheduled_time}
            onChange={(e) => setForm({ ...form, scheduled_time: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
        </div>

        {/* Fotografia do Monumento */}
        <div
          className="df-input p-3.5 space-y-2.5"
          style={{ borderStyle: 'dashed' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold flex items-center gap-1.5">
              <span>📸 Fotografia do Monumento</span>
              <span className="font-normal" style={{ color: 'var(--muted)' }}>
                (preenchida automaticamente pela IA ou carregada manualmente)
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleRefreshPhoto}
                disabled={searchingPhoto || !form.name}
                className="df-input px-2.5 py-1 text-xs font-semibold flex items-center gap-1 hover:opacity-90 disabled:opacity-50"
                title="Procurar foto do monumento na Wikimedia Commons"
              >
                <span>{searchingPhoto ? '⏳' : '🔍'}</span>
                <span>{searchingPhoto ? 'A procurar...' : 'Procurar Foto IA'}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="df-input px-2.5 py-1 text-xs font-semibold flex items-center gap-1 hover:opacity-90"
                title="Carregar fotografia do computador"
              >
                <span>🖼️</span>
                <span>Carregar Foto</span>
              </button>
              {form.hero_photo_url && (
                <button
                  type="button"
                  onClick={() => {
                    setForm({ ...form, hero_photo_url: '' });
                    setPhotoLoadError(false);
                  }}
                  className="df-input px-2 py-1 text-xs font-semibold"
                  style={{ color: 'var(--red)' }}
                  title="Remover fotografia"
                >
                  ✕
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleLocalPhotoUpload}
                className="hidden"
              />
            </div>
          </div>

          <input
            placeholder="URL da fotografia do monumento (ou usa os botões acima)"
            value={form.hero_photo_url}
            onChange={(e) => {
              setPhotoLoadError(false);
              setForm({ ...form, hero_photo_url: e.target.value });
            }}
            className="df-input w-full px-3 py-1.5 text-xs"
          />

          {form.hero_photo_url && !photoLoadError && (
            <div className="relative rounded-xl overflow-hidden border" style={{ borderColor: 'var(--line)' }}>
              <img
                src={form.hero_photo_url}
                alt={form.name || 'Fotografia do monumento'}
                onError={() => setPhotoLoadError(true)}
                className="w-full max-h-60 object-cover block"
              />
            </div>
          )}
          {photoLoadError && (
            <p className="text-xs m-0" style={{ color: 'var(--red)' }}>
              ⚠️ Não foi possível pré-visualizar este link de imagem. Experimenta clicar em "Procurar Foto IA" ou carregar uma foto local.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            placeholder="Localização"
            value={form.location_details}
            onChange={(e) => setForm({ ...form, location_details: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
          <input
            placeholder="Classificação Patrimonial"
            value={form.classification}
            onChange={(e) => setForm({ ...form, classification: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
          <input
            placeholder="Período de Construção"
            value={form.construction_period}
            onChange={(e) => setForm({ ...form, construction_period: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
          <input
            placeholder="Estilos Arquitetónicos"
            value={form.architectural_styles}
            onChange={(e) => setForm({ ...form, architectural_styles: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
        </div>

        <input
          placeholder="Dimensões & Especificações"
          value={form.dimensions_specs}
          onChange={(e) => setForm({ ...form, dimensions_specs: e.target.value })}
          className="df-input w-full px-3 py-2 text-sm"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <textarea
            rows={3}
            placeholder="Curiosidades históricas"
            value={form.curiosities}
            onChange={(e) => setForm({ ...form, curiosities: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
          <textarea
            rows={3}
            placeholder="Dicas de visita"
            value={form.visitor_tips}
            onChange={(e) => setForm({ ...form, visitor_tips: e.target.value })}
            className="df-input px-3 py-2 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xs" style={{ color: 'var(--muted)' }}>
            📍{' '}
            {typeof form.latitude === 'number' && typeof form.longitude === 'number'
              ? `GPS: ${form.latitude.toFixed(5)}, ${form.longitude.toFixed(5)}`
              : 'Coordenadas GPS preenchidas pela IA'}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white shadow transition"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {saving
              ? 'A guardar...'
              : form.id
              ? '💾 Atualizar Ficha Cultural'
              : '💾 Guardar Ficha Cultural'}
          </button>
        </div>
      </form>

      {savedPois.length > 0 && (
        <div className="df-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold m-0">📚 Fichas Culturais Guardadas</h3>
            <span className="df-pill">{savedPois.length}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {savedPois.map((p) => (
              <div
                key={p.id}
                className="df-input overflow-hidden flex flex-col justify-between text-xs"
              >
                <div>
                  {p.hero_photo_url && (
                    <img
                      src={p.hero_photo_url}
                      alt={p.name}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-full h-32 object-cover block border-b"
                      style={{ borderColor: 'var(--line)' }}
                    />
                  )}
                  <div className="p-3.5">
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm truncate">{p.name}</div>
                        <div className="mt-0.5" style={{ color: 'var(--accent-bright)' }}>
                          {p.city} {p.scheduled_time ? `• ${String(p.scheduled_time).slice(0, 5)}` : ''}
                        </div>
                        {p.classification && (
                          <div className="truncate mt-1" style={{ color: 'var(--muted)' }}>
                            {p.classification}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  className="px-3.5 py-2 border-t flex items-center justify-end gap-1.5"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <button
                    type="button"
                    onClick={() => handlePrintPoiPdf(p)}
                    title="Imprimir / Guardar PDF desta ficha técnica"
                    className="df-input px-2 py-1 rounded-lg font-semibold flex items-center gap-1 hover:opacity-90"
                  >
                    <span>📄</span>
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEditPoi(p)}
                    title="Editar ficha técnica"
                    className="px-2.5 py-1 rounded-lg font-semibold text-white transition"
                    style={{ background: 'var(--accent)' }}
                  >
                    ✎ Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePoi(p)}
                    title="Remover ficha"
                    style={{ color: 'var(--red)' }}
                    className="font-bold px-1.5 py-1"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
