import React, { useState, useEffect } from 'react';
import { getSupabaseClient } from '../lib/supabase';

export default function VaultAndStaysStudio({ tripId, userId, onDataChanged }) {
  const supabase = getSupabaseClient();
  const [pois, setPois] = useState([]);
  const [docs, setDocs] = useState([]);
  const [stays, setStays] = useState([]);
  const [savingDoc, setSavingDoc] = useState(false);
  const [savingStay, setSavingStay] = useState(false);
  const [file, setFile] = useState(null);
  const [roadbookFile, setRoadbookFile] = useState(null);
  const [roadbookTitle, setRoadbookTitle] = useState('');
  const [roadbookNotes, setRoadbookNotes] = useState('');
  const [savingRoadbook, setSavingRoadbook] = useState(false);
  const [openingRoadbook, setOpeningRoadbook] = useState(false);

  const [docForm, setDocForm] = useState({
    title: '',
    doc_type: 'ticket',
    poi_id: '',
    qr_code_payload: '',
    valid_date: '',
    notes: '',
  });

  const [stayForm, setStayForm] = useState({
    name: '',
    address: '',
    check_in_date: '',
    check_out_date: '',
    booking_reference: '',
    has_private_parking: true,
    parking_notes: '',
    total_cost: '',
  });

  useEffect(() => {
    loadData();
  }, [tripId]);

  async function loadData() {
    const [pRes, dRes, sRes] = await Promise.all([
      supabase.from('pois').select('id, name, city').eq('trip_id', tripId),
      supabase.from('vault_documents').select('*').eq('trip_id', tripId).order('created_at', { ascending: false }),
      supabase.from('accommodations').select('*').eq('trip_id', tripId).order('check_in_date', { ascending: true }),
    ]);
    setPois(pRes.data || []);
    setDocs(dRes.data || []);
    setStays(sRes.data || []);
  }

  const integralRoadbookDoc = docs.find((d) => d.doc_type === 'roadbook_pdf') || null;
  const standardDocs = docs.filter((d) => d.doc_type !== 'roadbook_pdf');

  async function handleSaveIntegralRoadbook(e) {
    e.preventDefault();
    if (!roadbookFile) {
      return alert('Seleciona o ficheiro PDF do Roadbook integral da viagem.');
    }
    setSavingRoadbook(true);
    try {
      if (integralRoadbookDoc) {
        if (integralRoadbookDoc.storage_path) {
          await supabase.storage.from('mototour-vault').remove([integralRoadbookDoc.storage_path]);
        }
        await supabase.from('vault_documents').delete().eq('id', integralRoadbookDoc.id);
      }

      const safeName = `roadbook_integral_${Date.now()}_${roadbookFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storagePath = `${userId}/${tripId}/${safeName}`;
      const { error: upErr } = await supabase.storage
        .from('mototour-vault')
        .upload(storagePath, roadbookFile, { contentType: roadbookFile.type || 'application/pdf' });
      if (upErr) throw upErr;

      const finalTitle =
        roadbookTitle.trim() || roadbookFile.name.replace(/\.pdf$/i, '') || 'Roadbook Integral da Viagem';

      const { error: dbErr } = await supabase.from('vault_documents').insert([
        {
          trip_id: tripId,
          poi_id: null,
          title: finalTitle,
          doc_type: 'roadbook_pdf',
          storage_path: storagePath,
          file_mime_type: roadbookFile.type || 'application/pdf',
          qr_code_payload: null,
          valid_date: null,
          notes: roadbookNotes.trim() || null,
        },
      ]);
      if (dbErr) throw dbErr;

      setRoadbookFile(null);
      setRoadbookTitle('');
      setRoadbookNotes('');
      loadData();
      if (onDataChanged) onDataChanged();
      alert('Roadbook Integral em PDF guardado e sincronizado com o MotoAtlas Tour!');
    } catch (err) {
      alert('Erro ao guardar Roadbook PDF: ' + err.message);
    } finally {
      setSavingRoadbook(false);
    }
  }

  async function handleOpenIntegralRoadbook(doc) {
    if (!doc?.storage_path) return;
    setOpeningRoadbook(true);
    try {
      const { data, error } = await supabase.storage
        .from('mototour-vault')
        .createSignedUrl(doc.storage_path, 3600);
      if (error) throw error;
      if (data?.signedUrl) {
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      alert('Não foi possível abrir o PDF: ' + err.message);
    } finally {
      setOpeningRoadbook(false);
    }
  }

  async function handleSaveDocument(e) {
    e.preventDefault();
    if (!file && !docForm.qr_code_payload) {
      return alert('Anexa um ficheiro (PDF/Imagem) ou introduz o texto/código do QR Code.');
    }
    setSavingDoc(true);
    try {
      let storagePath = '';
      let mimeType = null;

      if (file) {
        const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        storagePath = `${userId}/${tripId}/${safeName}`;
        mimeType = file.type;
        const { error: upErr } = await supabase.storage.from('mototour-vault').upload(storagePath, file);
        if (upErr) throw upErr;
      }

      const { error: dbErr } = await supabase.from('vault_documents').insert([
        {
          trip_id: tripId,
          poi_id: docForm.poi_id || null,
          title: docForm.title,
          doc_type: docForm.doc_type,
          storage_path: storagePath,
          file_mime_type: mimeType,
          qr_code_payload: docForm.qr_code_payload || null,
          valid_date: docForm.valid_date || null,
          notes: docForm.notes || null,
        },
      ]);
      if (dbErr) throw dbErr;

      setDocForm({ title: '', doc_type: 'ticket', poi_id: '', qr_code_payload: '', valid_date: '', notes: '' });
      setFile(null);
      loadData();
      if (onDataChanged) onDataChanged();
      alert('Bilhete / Documento guardado no Cofre!');
    } catch (err) {
      alert('Erro ao guardar documento: ' + err.message);
    } finally {
      setSavingDoc(false);
    }
  }

  async function handleDeleteDoc(doc) {
    if (!confirm(`Remover "${doc.title}"?`)) return;
    if (doc.storage_path) await supabase.storage.from('mototour-vault').remove([doc.storage_path]);
    await supabase.from('vault_documents').delete().eq('id', doc.id);
    loadData();
    if (onDataChanged) onDataChanged();
  }

  async function handleSaveStay(e) {
    e.preventDefault();
    setSavingStay(true);
    try {
      const { error } = await supabase.from('accommodations').insert([
        {
          trip_id: tripId,
          name: stayForm.name,
          address: stayForm.address || null,
          check_in_date: stayForm.check_in_date || null,
          check_out_date: stayForm.check_out_date || null,
          booking_reference: stayForm.booking_reference || null,
          has_private_parking: stayForm.has_private_parking,
          parking_notes: stayForm.parking_notes || null,
          total_cost: stayForm.total_cost ? Number(stayForm.total_cost) : null,
        },
      ]);
      if (error) throw error;
      setStayForm({ name: '', address: '', check_in_date: '', check_out_date: '', booking_reference: '', has_private_parking: true, parking_notes: '', total_cost: '' });
      loadData();
      if (onDataChanged) onDataChanged();
      alert('Alojamento registado!');
    } catch (err) {
      alert('Erro ao guardar hotel: ' + err.message);
    } finally {
      setSavingStay(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Cartão de Destaque: Versão Integral do Roadbook em PDF */}
      <div
        className="df-card p-5 space-y-4"
        style={{ borderLeft: '4px solid var(--gold)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--line)' }}>
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: 'var(--gold)' }}>
              📘 Documento Oficial da Viagem · Sincronizado com MotoAtlas Tour
            </div>
            <h2 className="text-lg font-bold m-0 mt-0.5">Roadbook Integral em PDF</h2>
            <p className="text-xs mt-0.5 m-0" style={{ color: 'var(--muted)' }}>
              Guarda aqui a versão completa paginada do roteiro em PDF para toda a comitiva consultar e descarregar no telemóvel.
            </p>
          </div>
          {integralRoadbookDoc && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={openingRoadbook}
                onClick={() => handleOpenIntegralRoadbook(integralRoadbookDoc)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white shadow"
                style={{ background: '#059669' }}
              >
                {openingRoadbook ? '⏳ A abrir...' : '📄 Abrir / Descarregar PDF'}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteDoc(integralRoadbookDoc)}
                className="df-input px-3 py-2 rounded-xl text-xs font-bold"
                style={{ color: 'var(--red)' }}
                title="Remover Roadbook Integral"
              >
                🗑️
              </button>
            </div>
          )}
        </div>

        {integralRoadbookDoc && (
          <div
            className="df-input p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{ borderColor: 'var(--gold)' }}
          >
            <div className="space-y-0.5">
              <div className="font-bold text-sm">📘 {integralRoadbookDoc.title}</div>
              <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Carregado em{' '}
                {new Date(integralRoadbookDoc.created_at).toLocaleString('pt-PT', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {integralRoadbookDoc.notes ? ` · ${integralRoadbookDoc.notes}` : ''}
              </div>
            </div>
            <span
              className="px-2.5 py-1 rounded-full text-[11px] font-bold"
              style={{ background: 'var(--gold-soft)', color: 'var(--gold)' }}
            >
              ✓ Disponível na Comitiva
            </span>
          </div>
        )}

        <form onSubmit={handleSaveIntegralRoadbook} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
          <input
            placeholder={
              integralRoadbookDoc
                ? 'Novo título para substituir versão (ex.: Roadbook v2 Final)'
                : 'Título do Roadbook (ex.: Roadbook Integral Zafra 2027)'
            }
            value={roadbookTitle}
            onChange={(e) => setRoadbookTitle(e.target.value)}
            className="df-input md:col-span-4 px-3 py-2.5 text-xs"
          />
          <input
            placeholder="Nota de versão / observações (opcional)"
            value={roadbookNotes}
            onChange={(e) => setRoadbookNotes(e.target.value)}
            className="df-input md:col-span-3 px-3 py-2.5 text-xs"
          />
          <div className="df-input md:col-span-3 flex items-center justify-between gap-2 px-3 py-2">
            <span className="text-xs truncate" style={{ color: 'var(--muted)' }}>
              {roadbookFile ? roadbookFile.name : 'Selecionar ficheiro .PDF'}
            </span>
            <label
              className="cursor-pointer px-2.5 py-1 rounded-lg text-xs font-semibold text-white shrink-0"
              style={{ background: 'var(--accent)' }}
            >
              PDF
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => setRoadbookFile(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={savingRoadbook || !roadbookFile}
            className="md:col-span-2 py-2.5 px-3 rounded-xl text-xs font-bold text-white shadow transition disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {savingRoadbook
              ? '⏳ A enviar...'
              : integralRoadbookDoc
              ? '🔄 Substituir PDF'
              : '💾 Guardar PDF'}
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div className="df-card p-5 space-y-4">
        <div className="border-b pb-3" style={{ borderColor: 'var(--line)' }}>
          <h2 className="text-lg font-bold m-0">🎟️ Cofre de Bilhetes &amp; Documentos</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            Sincroniza offline com o MotoAtlas Tour
          </p>
        </div>
        <form onSubmit={handleSaveDocument} className="space-y-3">
          <div className="grid grid-cols-3 gap-2.5">
            <input
              required
              placeholder="Título (ex.: Alhambra 10h30)"
              value={docForm.title}
              onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
              className="df-input col-span-2 px-3 py-2 text-sm"
            />
            <select
              value={docForm.doc_type}
              onChange={(e) => setDocForm({ ...docForm, doc_type: e.target.value })}
              className="df-input px-2 py-2 text-xs"
            >
              <option value="ticket">🎟️ Bilhete</option>
              <option value="hotel_voucher">🏨 Voucher</option>
              <option value="insurance">🛡️ Seguro</option>
              <option value="vehicle_doc">🏍️ Doc. Mota</option>
              <option value="personal_id">🪪 ID</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={docForm.poi_id}
              onChange={(e) => setDocForm({ ...docForm, poi_id: e.target.value })}
              className="df-input px-3 py-2 text-xs"
            >
              <option value="">Associar a Monumento</option>
              {pois.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.city})
                </option>
              ))}
            </select>
            <input
              type="date"
              value={docForm.valid_date}
              onChange={(e) => setDocForm({ ...docForm, valid_date: e.target.value })}
              className="df-input px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Código / Texto para QR Offline (Opcional)</label>
            <input
              placeholder="Cola o código do bilhete para gerar QR no telemóvel"
              value={docForm.qr_code_payload}
              onChange={(e) => setDocForm({ ...docForm, qr_code_payload: e.target.value })}
              className="df-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="df-input flex items-center justify-between gap-3 p-2.5">
            <span className="text-xs truncate" style={{ color: 'var(--muted)' }}>
              {file ? file.name : 'Anexar PDF ou Imagem (Opcional)'}
            </span>
            <label
              className="cursor-pointer px-3 py-1.5 rounded-lg text-xs font-semibold text-white shrink-0"
              style={{ background: 'var(--accent)' }}
            >
              Escolher
              <input type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} className="hidden" />
            </label>
          </div>
          <button
            type="submit"
            disabled={savingDoc}
            className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow transition"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {savingDoc ? 'A enviar para o cofre...' : '💾 Guardar no Cofre'}
          </button>
        </form>

        <div className="space-y-2 pt-3 border-t max-h-60 overflow-y-auto" style={{ borderColor: 'var(--line)' }}>
          {standardDocs.map((d) => (
            <div key={d.id} className="df-input p-3 flex justify-between items-center text-xs">
              <div>
                <div className="font-semibold">{d.title}</div>
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  {d.qr_code_payload ? 'QR Code ativo' : ''} {d.storage_path ? '• PDF/Imagem anexado' : ''}
                </div>
              </div>
              <button onClick={() => handleDeleteDoc(d)} style={{ color: 'var(--red)' }} className="px-2 font-bold">
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="df-card p-5 space-y-4">
        <div className="border-b pb-3" style={{ borderColor: 'var(--line)' }}>
          <h2 className="text-lg font-bold m-0">🏨 Alojamentos &amp; Pernoitas</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            Reservas e estacionamento sincronizados
          </p>
        </div>
        <form onSubmit={handleSaveStay} className="space-y-3">
          <input
            required
            placeholder="Nome do Hotel / Alojamento *"
            value={stayForm.name}
            onChange={(e) => setStayForm({ ...stayForm, name: e.target.value })}
            className="df-input w-full px-3 py-2 text-sm"
          />
          <input
            placeholder="Morada completa"
            value={stayForm.address}
            onChange={(e) => setStayForm({ ...stayForm, address: e.target.value })}
            className="df-input w-full px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold mb-1">Check-in</label>
              <input
                type="date"
                value={stayForm.check_in_date}
                onChange={(e) => setStayForm({ ...stayForm, check_in_date: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Check-out</label>
              <input
                type="date"
                value={stayForm.check_out_date}
                onChange={(e) => setStayForm({ ...stayForm, check_out_date: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              placeholder="Ref. Reserva (ex.: Booking #1234)"
              value={stayForm.booking_reference}
              onChange={(e) => setStayForm({ ...stayForm, booking_reference: e.target.value })}
              className="df-input px-3 py-2 text-xs font-mono"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Custo Total (€)"
              value={stayForm.total_cost}
              onChange={(e) => setStayForm({ ...stayForm, total_cost: e.target.value })}
              className="df-input px-3 py-2 text-xs font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={stayForm.has_private_parking}
              onChange={(e) => setStayForm({ ...stayForm, has_private_parking: e.target.checked })}
            />
            Tem garagem / estacionamento privativo para mota
          </label>
          <input
            placeholder="Notas de estacionamento"
            value={stayForm.parking_notes}
            onChange={(e) => setStayForm({ ...stayForm, parking_notes: e.target.value })}
            className="df-input w-full px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={savingStay}
            className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow transition"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {savingStay ? 'A guardar...' : '💾 Guardar Alojamento'}
          </button>
        </form>

        <div className="space-y-2 pt-3 border-t max-h-60 overflow-y-auto" style={{ borderColor: 'var(--line)' }}>
          {stays.map((s) => (
            <div key={s.id} className="df-input p-3 text-xs flex justify-between items-center">
              <div>
                <div className="font-semibold">{s.name}</div>
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  {s.check_in_date} → {s.check_out_date} {s.booking_reference ? `• Ref: ${s.booking_reference}` : ''}
                </div>
              </div>
              {s.has_private_parking && (
                <span className="font-bold" style={{ color: 'var(--accent-bright)' }}>
                  🅿️ Mota
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}
