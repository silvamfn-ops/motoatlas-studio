import React, { useState, useEffect } from 'react';
import { getSupabaseClient, buildMagicSetupUrl } from '../lib/supabase';

const INITIAL_FORM = {
  full_name: '',
  nickname: '',
  gender: 'M',
  birth_date: '',
  nationality: 'Portuguesa',
  doc_type: 'CC',
  doc_number: '',
  phone: '',
  email: '',
  role: 'rider',
  bike_model: '',
  bike_plate: '',
  paired_rider_id: '',
  dietary_notes: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  blood_type: '',
  medical_notes: '',
  insurance_policy: '',
  road_access: true,
  tour_access: true,
  invite_status: 'pending',
};

export default function TravelersAndAccessStudio({ tripId, tripTitle, onDataChanged }) {
  const supabase = getSupabaseClient();
  const [travelers, setTravelers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(INITIAL_FORM);

  // Modo Privacidade & PIN de Seguranca
  const [privacyUnlocked, setPrivacyUnlocked] = useState(false);
  const [savedPin, setSavedPin] = useState(() => localStorage.getItem('ma_privacy_pin') || '');
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinMode, setPinMode] = useState('unlock'); // 'unlock' | 'set'

  // Links das aplicacoes Road e Tour (configuraveis por viagem ou localmente)
  const [roadAppUrl, setRoadAppUrl] = useState(
    () => localStorage.getItem('ma_road_app_url') || window.location.origin.replace('studio', 'road')
  );
  const [tourAppUrl, setTourAppUrl] = useState(
    () => localStorage.getItem('ma_tour_app_url') || window.location.origin.replace('studio', 'tour')
  );
  const [showAppUrlsEditor, setShowAppUrlsEditor] = useState(false);

  const [statusMsg, setStatusMsg] = useState(null);
  const [sendingInviteId, setSendingInviteId] = useState(null);

  useEffect(() => {
    localStorage.setItem('ma_road_app_url', roadAppUrl);
  }, [roadAppUrl]);

  useEffect(() => {
    localStorage.setItem('ma_tour_app_url', tourAppUrl);
  }, [tourAppUrl]);

  useEffect(() => {
    if (tripId) {
      cancelEdit();
      loadTravelers();
    }
  }, [tripId]);

  async function loadTravelers() {
    setLoading(true);
    const { data, error } = await supabase
      .from('trip_travelers')
      .select('*')
      .eq('trip_id', tripId)
      .order('created_at', { ascending: true });

    if (error) {
      console.warn('Tabela trip_travelers ainda nao criada ou erro:', error.message);
      setTravelers([]);
    } else {
      setTravelers(data || []);
    }
    setLoading(false);
  }

  function handleTogglePrivacy() {
    if (privacyUnlocked) {
      setPrivacyUnlocked(false);
      return;
    }
    if (!savedPin) {
      setPrivacyUnlocked(true);
      return;
    }
    setPinMode('unlock');
    setPinInput('');
    setShowPinModal(true);
  }

  function handleOpenSetPin() {
    setPinMode('set');
    setPinInput('');
    setShowPinModal(true);
  }

  function handlePinSubmit(e) {
    e.preventDefault();
    const clean = pinInput.trim();
    if (pinMode === 'set') {
      if (!clean) {
        localStorage.removeItem('ma_privacy_pin');
        setSavedPin('');
        setShowPinModal(false);
        setStatusMsg({ type: 'success', text: 'PIN de segurança removido.' });
        return;
      }
      if (clean.length < 4) {
        return alert('O PIN deve ter pelo menos 4 dígitos.');
      }
      localStorage.setItem('ma_privacy_pin', clean);
      setSavedPin(clean);
      setPrivacyUnlocked(true);
      setShowPinModal(false);
      setStatusMsg({ type: 'success', text: 'PIN de segurança definido! Os dados sensíveis estão protegidos.' });
    } else {
      if (clean === savedPin) {
        setPrivacyUnlocked(true);
        setShowPinModal(false);
      } else {
        alert('PIN incorreto.');
      }
    }
  }

  function maskValue(val, visibleChars = 3) {
    if (!val) return '—';
    if (privacyUnlocked) return val;
    const str = String(val);
    if (str.length <= visibleChars) return '••••';
    return '•••• ' + str.slice(-visibleChars);
  }

  function handleEdit(t) {
    setEditingId(t.id);
    setStatusMsg(null);
    setForm({
      full_name: t.full_name || '',
      nickname: t.nickname || '',
      gender: t.gender || 'M',
      birth_date: t.birth_date || '',
      nationality: t.nationality || 'Portuguesa',
      doc_type: t.doc_type || 'CC',
      doc_number: t.doc_number || '',
      phone: t.phone || '',
      email: t.email || '',
      role: t.role || 'rider',
      bike_model: t.bike_model || '',
      bike_plate: t.bike_plate || '',
      paired_rider_id: t.paired_rider_id || '',
      dietary_notes: t.dietary_notes || '',
      emergency_contact_name: t.emergency_contact_name || '',
      emergency_contact_phone: t.emergency_contact_phone || '',
      blood_type: t.blood_type || '',
      medical_notes: t.medical_notes || '',
      insurance_policy: t.insurance_policy || '',
      road_access: t.road_access !== false,
      tour_access: t.tour_access !== false,
      invite_status: t.invite_status || 'pending',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(INITIAL_FORM);
    setStatusMsg(null);
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!tripId) return;
    if (!form.full_name.trim()) {
      setStatusMsg({ type: 'error', text: 'Indica o nome completo do viajante.' });
      return;
    }

    setSaving(true);
    setStatusMsg(null);

    try {
      const payload = {
        trip_id: tripId,
        full_name: form.full_name.trim(),
        nickname: form.nickname.trim() || null,
        gender: form.gender || null,
        birth_date: form.birth_date || null,
        nationality: form.nationality.trim() || null,
        doc_type: form.doc_type || 'CC',
        doc_number: form.doc_number.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim().toLowerCase() || null,
        role: form.role,
        bike_model: form.role === 'rider' ? form.bike_model.trim() || null : null,
        bike_plate: form.role === 'rider' ? form.bike_plate.trim().toUpperCase() || null : null,
        paired_rider_id: form.role === 'passenger' && form.paired_rider_id ? form.paired_rider_id : null,
        dietary_notes: form.dietary_notes.trim() || null,
        emergency_contact_name: form.emergency_contact_name.trim() || null,
        emergency_contact_phone: form.emergency_contact_phone.trim() || null,
        blood_type: form.blood_type || null,
        medical_notes: form.medical_notes.trim() || null,
        insurance_policy: form.insurance_policy.trim() || null,
        road_access: Boolean(form.road_access),
        tour_access: Boolean(form.tour_access),
        invite_status: form.invite_status || 'pending',
      };

      if (editingId) {
        const { error } = await supabase.from('trip_travelers').update(payload).eq('id', editingId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('trip_travelers').insert([payload]);
        if (error) throw error;
      }

      const wasEditing = Boolean(editingId);
      cancelEdit();
      await loadTravelers();
      if (onDataChanged) onDataChanged();
      setStatusMsg({
        type: 'success',
        text: wasEditing
          ? `Ficha de "${payload.full_name}" atualizada!`
          : `"${payload.full_name}" adicionado à comitiva!`,
      });
    } catch (err) {
      if (err.message && err.message.includes('trip_travelers')) {
        setStatusMsg({
          type: 'error',
          text: 'Executa primeiro o ficheiro "supabase-migration-v9.2.0.sql" no SQL Editor do Supabase.',
        });
      } else {
        setStatusMsg({ type: 'error', text: 'Erro ao guardar viajante: ' + err.message });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(t) {
    if (!confirm(`Remover "${t.full_name}" da comitiva desta viagem?`)) return;
    const { error } = await supabase.from('trip_travelers').delete().eq('id', t.id);
    if (error) {
      alert('Erro ao remover: ' + error.message);
    } else {
      if (editingId === t.id) cancelEdit();
      loadTravelers();
      if (onDataChanged) onDataChanged();
    }
  }

  function buildTravelerInvitePayload(t) {
    const setupUrl = buildMagicSetupUrl();
    const setupToken = setupUrl ? new URL(setupUrl).searchParams.get('setup') : '';

    const roadLink = setupToken
      ? `${roadAppUrl.replace(/\/$/, '')}/?setup=${encodeURIComponent(setupToken)}&trip=${tripId}&email=${encodeURIComponent(t.email || '')}`
      : `${roadAppUrl.replace(/\/$/, '')}/?trip=${tripId}`;

    const tourLink = setupToken
      ? `${tourAppUrl.replace(/\/$/, '')}/?setup=${encodeURIComponent(setupToken)}&trip=${tripId}&email=${encodeURIComponent(t.email || '')}`
      : `${tourAppUrl.replace(/\/$/, '')}/?trip=${tripId}`;

    const appsList = [
      t.road_access ? `• MotoAtlas Road (Navegação, Etapas & Radar Grupo): ${roadLink}` : null,
      t.tour_access ? `• MotoAtlas Tour (Guia Cultural, Hotéis & Cofre de Bilhetes): ${tourLink}` : null,
    ].filter(Boolean);

    const subject = `Convite MotoAtlas: ${tripTitle || 'Expedição de Mota'}`;
    const body = [
      `Olá ${t.nickname || t.full_name},`,
      ``,
      `Foste adicionado(a) à comitiva da viagem "${tripTitle || 'MotoAtlas'}" (${t.role === 'rider' ? 'Condutor' : 'Passageiro'}).`,
      ``,
      `Acede às aplicações da expedição através dos links abaixo e inicia sessão (ou define a tua palavra-passe no primeiro acesso) com o teu email (${t.email || 'este email'}):`,
      ``,
      ...appsList,
      ``,
      `Nota: Ao abrir o link pela primeira vez, a ligação à viagem fica configurada automaticamente no teu telemóvel.`,
      ``,
      `Boas curvas!`,
    ].join('\n');

    return { subject, body, roadLink, tourLink };
  }

  async function handleSendInvite(t) {
    if (!t.email) {
      return alert('Este viajante ainda não tem email preenchido. Edita a ficha e adiciona o email primeiro.');
    }
    if (!t.road_access && !t.tour_access) {
      return alert('Ativa pelo menos o acesso ao MotoAtlas Road ou MotoAtlas Tour para este viajante.');
    }

    setSendingInviteId(t.id);
    try {
      const { subject, body } = buildTravelerInvitePayload(t);

      // Tenta invocar Edge Function opcional 'invite-traveler' se existir no Supabase, senao usa mailto + clipboard
      let sentViaEdge = false;
      try {
        const { error: fnErr } = await supabase.functions.invoke('invite-traveler', {
          body: {
            email: t.email,
            fullName: t.full_name,
            tripId,
            tripTitle,
            roadAccess: t.road_access,
            tourAccess: t.tour_access,
            roadUrl: roadAppUrl,
            tourUrl: tourAppUrl,
          },
        });
        if (!fnErr) sentViaEdge = true;
      } catch (_e) {}

      await supabase
        .from('trip_travelers')
        .update({
          invite_status: 'invited',
          invited_at: new Date().toISOString(),
        })
        .eq('id', t.id);

      await loadTravelers();

      if (sentViaEdge) {
        setStatusMsg({
          type: 'success',
          text: `Convite oficial enviado por email para ${t.email}!`,
        });
      } else {
        // Copia o texto completo para a area de transferencia e abre o cliente de email predefinido
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(`${subject}\n\n${body}`).catch(() => {});
        }
        window.location.href = `mailto:${encodeURIComponent(t.email)}?subject=${encodeURIComponent(
          subject
        )}&body=${encodeURIComponent(body)}`;
        setStatusMsg({
          type: 'success',
          text: `Convite preparado para ${t.email} (também copiado para a área de transferência).`,
        });
      }
    } finally {
      setSendingInviteId(null);
    }
  }

  function handleCopyBookingList() {
    if (travelers.length === 0) return;
    const ridersCount = travelers.filter((t) => t.role === 'rider').length;
    const passengersCount = travelers.filter((t) => t.role === 'passenger').length;

    const lines = [
      `LISTA DE RESERVA — ${tripTitle || 'VIAGEM'}`,
      `Total: ${travelers.length} pessoa(s) (${ridersCount} condutor(es) + ${passengersCount} passageiro(s)) | ${ridersCount} mota(s)`,
      `----------------------------------------`,
      ...travelers.map((t, idx) => {
        const docPart = t.doc_number ? `${t.doc_type || 'Doc'}: ${t.doc_number}` : 'Sem doc.';
        const platePart = t.role === 'rider' && t.bike_plate ? ` | Mota: ${t.bike_plate}` : '';
        const dietPart = t.dietary_notes ? ` | Dieta: ${t.dietary_notes}` : '';
        return `${idx + 1}. ${t.full_name} (${t.gender || '-'}) — ${docPart}${platePart}${dietPart}`;
      }),
    ];

    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setStatusMsg({
        type: 'success',
        text: 'Lista para reservas (nomes, documentos, matrículas e dietas) copiada! Dados médicos foram omitidos por segurança.',
      });
    });
  }

  const riders = travelers.filter((t) => t.role === 'rider');
  const passengers = travelers.filter((t) => t.role === 'passenger');

  return (
    <div className="space-y-5">
      {/* Barra Superior de Seguranca, Estatisticas da Comitiva e Links Road/Tour */}
      <div className="df-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold m-0">👥 Comitiva, Segurança &amp; Convites Road / Tour</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              {travelers.length} participante(s) • {riders.length} condutor(es) / mota(s) • {passengers.length}{' '}
              passageiro(s)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePrivacy}
              className="df-input px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5"
              style={
                privacyUnlocked
                  ? { borderColor: 'var(--warn)', color: 'var(--warn)' }
                  : { borderColor: 'var(--good)', color: 'var(--good)' }
              }
              title="Ocultar ou revelar números de documentos, seguros e dados médicos"
            >
              <span>{privacyUnlocked ? '🔓 Dados Visíveis (Ocultar)' : '🔒 Modo Privacidade Ativo'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenSetPin}
              className="df-input px-3 py-1.5 text-xs font-semibold"
              title="Definir ou alterar PIN de desbloqueio dos dados sensíveis"
            >
              🛡️ {savedPin ? 'Alterar PIN' : 'Definir PIN'}
            </button>

            <button
              type="button"
              onClick={() => setShowAppUrlsEditor(!showAppUrlsEditor)}
              className="df-input px-3 py-1.5 text-xs font-semibold"
              title="Configurar endereços das aplicações MotoAtlas Road e MotoAtlas Tour"
            >
              🔗 URLs Road/Tour
            </button>

            {travelers.length > 0 && (
              <button
                type="button"
                onClick={handleCopyBookingList}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white shadow-sm"
                style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
                title="Copia apenas nomes, documentos, matrículas e restrições alimentares para colar em reservas de hotéis/monumentos"
              >
                📋 Copiar Lista p/ Reservas
              </button>
            )}
          </div>
        </div>

        {showAppUrlsEditor && (
          <div
            className="p-3.5 rounded-xl border grid grid-cols-1 md:grid-cols-2 gap-3 text-xs"
            style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
          >
            <div>
              <label className="block font-semibold mb-1">URL da Aplicação MotoAtlas Road</label>
              <input
                type="url"
                value={roadAppUrl}
                onChange={(e) => setRoadAppUrl(e.target.value)}
                placeholder="https://teu-utilizador.github.io/motoatlas-road"
                className="df-input w-full px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">URL da Aplicação MotoAtlas Tour</label>
              <input
                type="url"
                value={tourAppUrl}
                onChange={(e) => setTourAppUrl(e.target.value)}
                placeholder="https://teu-utilizador.github.io/motoatlas-tour"
                className="df-input w-full px-3 py-2 font-mono text-xs"
              />
            </div>
            <p className="md:col-span-2 text-[11px] m-0" style={{ color: 'var(--muted)' }}>
              Estes endereços são incluídos automaticamente nos convites enviados por email aos viajantes.
            </p>
          </div>
        )}

        {statusMsg && (
          <div
            className="p-3 rounded-xl text-xs font-medium border"
            style={
              statusMsg.type === 'success'
                ? { background: 'rgba(16,185,129,0.12)', borderColor: 'var(--good)', color: 'var(--good)' }
                : { background: 'rgba(239,68,68,0.12)', borderColor: 'var(--red)', color: 'var(--red)' }
            }
          >
            {statusMsg.type === 'success' ? '✅ ' : '⚠️ '}
            {statusMsg.text}
          </div>
        )}
      </div>

      {/* Formulario de Adicao / Edicao de Viajante */}
      <form
        onSubmit={handleSave}
        className="df-card p-5 space-y-4"
        style={editingId ? { borderColor: 'var(--accent-bright)' } : undefined}
      >
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--line)' }}>
          <h3 className="text-base font-bold m-0">
            {editingId ? '✎ Editar Ficha do Viajante' : '➕ Adicionar Integrante à Expedição'}
          </h3>
          {editingId && (
            <button type="button" onClick={cancelEdit} className="df-input px-2.5 py-1 text-xs font-semibold">
              ✕ Cancelar Edição
            </button>
          )}
        </div>

        {/* Bloco 1: Identificacao & Contactos */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Nome Completo (Documento) *</label>
            <input
              required
              placeholder="Ex.: João Manuel Silva"
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Alcunha / Nome Curto</label>
            <input
              placeholder="Ex.: João"
              value={form.nickname}
              onChange={(e) => setForm({ ...form, nickname: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Sexo</label>
            <select
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm"
            >
              <option value="M">Masculino</option>
              <option value="F">Feminino</option>
              <option value="O">Outro</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Telemóvel</label>
            <input
              type="tel"
              placeholder="+351 912 345 678"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Email (para Convite &amp; Login)</label>
            <input
              type="email"
              placeholder="viajante@email.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tipo Documento</label>
            <select
              value={form.doc_type}
              onChange={(e) => setForm({ ...form, doc_type: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm"
            >
              <option value="CC">Cartão de Cidadão</option>
              <option value="PASSPORT">Passaporte</option>
              <option value="DNI">DNI / Outro</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">N.º Documento (Reservas)</label>
            <input
              placeholder="12345678 9 ZZ0"
              value={form.doc_number}
              onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
              className="df-input w-full px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>

        {/* Bloco 2: Mota & Papel na Viagem */}
        <div
          className="p-3.5 rounded-xl border space-y-3"
          style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
        >
          <div className="text-xs font-bold" style={{ color: 'var(--accent-bright)' }}>
            🏍️ Papel na Expedição &amp; Veículo
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Função *</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="df-input w-full px-3 py-2 text-sm font-semibold"
              >
                <option value="rider">🏍️ Condutor (Piloto)</option>
                <option value="passenger">🪖 Passageiro (Pendura)</option>
              </select>
            </div>

            {form.role === 'rider' ? (
              <>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Mota (Marca / Modelo)</label>
                  <input
                    placeholder="Ex.: Honda NC750X"
                    value={form.bike_model}
                    onChange={(e) => setForm({ ...form, bike_model: e.target.value })}
                    className="df-input w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Matrícula</label>
                  <input
                    placeholder="AA-00-BB"
                    value={form.bike_plate}
                    onChange={(e) => setForm({ ...form, bike_plate: e.target.value.toUpperCase() })}
                    className="df-input w-full px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>
              </>
            ) : (
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold mb-1">Viaja na Mota de (Condutor)</label>
                <select
                  value={form.paired_rider_id}
                  onChange={(e) => setForm({ ...form, paired_rider_id: e.target.value })}
                  className="df-input w-full px-3 py-2 text-sm"
                >
                  <option value="">-- Selecionar condutor --</option>
                  {riders
                    .filter((r) => r.id !== editingId)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.full_name} {r.bike_model ? `(${r.bike_model}${r.bike_plate ? ` · ${r.bike_plate}` : ''})` : ''}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Restrições Alimentares / Alergias (Restaurantes)</label>
              <input
                placeholder="Ex.: Sem glúten, alergia a marisco, vegetariano..."
                value={form.dietary_notes}
                onChange={(e) => setForm({ ...form, dietary_notes: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Permissões de Acesso às Apps</label>
              <div className="flex flex-wrap items-center gap-4 pt-1.5 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={form.road_access}
                    onChange={(e) => setForm({ ...form, road_access: e.target.checked })}
                  />
                  <span>🧭 MotoAtlas Road</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={form.tour_access}
                    onChange={(e) => setForm({ ...form, tour_access: e.target.checked })}
                  />
                  <span>🏛️ MotoAtlas Tour</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Bloco 3: Seguranca & Emergencia SOS */}
        <div
          className="p-3.5 rounded-xl border space-y-3"
          style={{ background: 'rgba(239, 68, 68, 0.05)', borderColor: 'rgba(239, 68, 68, 0.25)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold" style={{ color: 'var(--red)' }}>
              🆘 Ficha de Segurança &amp; Emergência (Protegida por Privacidade)
            </span>
            <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
              Apenas visível para o organizador
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Contacto Emergência (Nome)</label>
              <input
                placeholder="Ex.: Maria Silva (Esposa)"
                value={form.emergency_contact_name}
                onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Telefone Emergência</label>
              <input
                type="tel"
                placeholder="+351 960 000 000"
                value={form.emergency_contact_phone}
                onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Grupo Sanguíneo</label>
              <select
                value={form.blood_type}
                onChange={(e) => setForm({ ...form, blood_type: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs font-mono"
              >
                <option value="">Desconhecido</option>
                <option value="A+">A+</option>
                <option value="A-">A-</option>
                <option value="B+">B+</option>
                <option value="B-">B-</option>
                <option value="AB+">AB+</option>
                <option value="AB-">AB-</option>
                <option value="O+">O+</option>
                <option value="O-">O-</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Apólice Seguro / CESD</label>
              <input
                placeholder="N.º Apólice Assistência"
                value={form.insurance_policy}
                onChange={(e) => setForm({ ...form, insurance_policy: e.target.value })}
                className="df-input w-full px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Alergias Medicamentosas / Notas Clínicas Importantes</label>
            <input
              placeholder="Ex.: Alérgico a penicilina, asmático..."
              value={form.medical_notes}
              onChange={(e) => setForm({ ...form, medical_notes: e.target.value })}
              className="df-input w-full px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white shadow transition disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {saving ? 'A guardar...' : editingId ? '💾 Guardar Alterações' : '💾 Guardar Integrante'}
          </button>
        </div>
      </form>

      {/* Lista de Integrantes & Envio de Convites */}
      <div className="df-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold m-0">🏍️ Integrantes Registados &amp; Acessos</h3>
          <span className="df-pill">{travelers.length}</span>
        </div>

        {loading ? (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            A carregar comitiva...
          </p>
        ) : travelers.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Ainda não existem viajantes registados nesta expedição. Adiciona acima os condutores e passageiros.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {travelers.map((t) => {
              const pairedRider =
                t.role === 'passenger' && t.paired_rider_id
                  ? travelers.find((x) => x.id === t.paired_rider_id)
                  : null;

              return (
                <div
                  key={t.id}
                  className="df-input p-4 space-y-3 text-xs border"
                  style={editingId === t.id ? { borderColor: 'var(--accent-bright)', borderWidth: '2px' } : undefined}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-sm">{t.full_name}</span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10.5px] font-bold"
                          style={
                            t.role === 'rider'
                              ? { background: 'rgba(107, 165, 216, 0.18)', color: 'var(--accent-bright)' }
                              : { background: 'rgba(245, 158, 11, 0.18)', color: 'var(--warn)' }
                          }
                        >
                          {t.role === 'rider' ? '🏍️ Condutor' : '🪖 Passageiro'}
                        </span>
                      </div>

                      {t.role === 'rider' ? (
                        <div className="mt-1 font-medium" style={{ color: 'var(--muted)' }}>
                          {t.bike_model || 'Mota não especificada'}{' '}
                          {t.bike_plate ? <span className="font-mono font-bold">({t.bike_plate})</span> : ''}
                        </div>
                      ) : (
                        <div className="mt-1" style={{ color: 'var(--muted)' }}>
                          {pairedRider
                            ? `Pendura de: ${pairedRider.full_name} (${pairedRider.bike_model || 'Mota'})`
                            : 'Passageiro (sem condutor associado)'}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEdit(t)}
                        className="px-2.5 py-1 rounded-lg font-semibold text-white"
                        style={{ background: 'var(--accent)' }}
                      >
                        ✎ Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(t)}
                        style={{ color: 'var(--red)' }}
                        className="p-1 font-bold"
                        title="Remover integrante"
                      >
                        🗑️
                      </button>
                    </div>
                  </div>

                  {/* Contactos & Documento */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t" style={{ borderColor: 'var(--line)' }}>
                    <div>
                      <span style={{ color: 'var(--muted)' }}>📞 Tel: </span>
                      <span className="font-mono">{t.phone || '—'}</span>
                    </div>
                    <div className="truncate">
                      <span style={{ color: 'var(--muted)' }}>✉️ </span>
                      <span>{t.email || '—'}</span>
                    </div>
                    <div>
                      <span style={{ color: 'var(--muted)' }}>🪪 {t.doc_type || 'Doc'}: </span>
                      <span className="font-mono font-semibold">{maskValue(t.doc_number, 3)}</span>
                    </div>
                    <div>
                      <span style={{ color: 'var(--muted)' }}>🩸 Sangue: </span>
                      <span className="font-mono font-bold">{privacyUnlocked ? t.blood_type || '—' : '••'}</span>
                    </div>
                  </div>

                  {/* Dados SOS Mascarados */}
                  {(t.emergency_contact_name || t.insurance_policy || t.medical_notes) && (
                    <div
                      className="p-2 rounded-lg text-[11px] space-y-0.5"
                      style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
                    >
                      {t.emergency_contact_name && (
                        <div>
                          🆘 SOS: <b>{t.emergency_contact_name}</b> ({maskValue(t.emergency_contact_phone, 4)})
                        </div>
                      )}
                      {t.insurance_policy && (
                        <div>
                          🛡️ Apólice: <span className="font-mono">{maskValue(t.insurance_policy, 4)}</span>
                        </div>
                      )}
                      {t.medical_notes && (
                        <div>
                          ⚕️ Notas: <span>{privacyUnlocked ? t.medical_notes : '•••• (desbloquear para ler)'}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Barra de Convite Road & Tour */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
                    style={{ borderColor: 'var(--line)' }}
                  >
                    <div className="flex items-center gap-1.5">
                      {t.road_access && <span className="df-pill">🧭 Road</span>}
                      {t.tour_access && <span className="df-pill">🏛️ Tour</span>}
                      {t.invite_status === 'invited' && (
                        <span className="text-[10.5px] font-bold" style={{ color: 'var(--good)' }}>
                          ✓ Convidado
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={sendingInviteId === t.id || !t.email}
                      onClick={() => handleSendInvite(t)}
                      className="px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white transition disabled:opacity-45"
                      style={{ background: '#059669' }}
                      title={
                        t.email
                          ? `Enviar convite de acesso às apps Road e Tour para ${t.email}`
                          : 'Preenche o email do viajante para enviar convite'
                      }
                    >
                      {sendingInviteId === t.id
                        ? '⏳ A enviar...'
                        : t.invite_status === 'invited'
                        ? '📨 Reenviar Convite'
                        : '📨 Enviar Convite por Email'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal de PIN de Seguranca */}
      {showPinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handlePinSubmit} className="df-card p-6 w-full max-w-xs space-y-4">
            <h3 className="text-base font-bold m-0">
              {pinMode === 'set' ? '🛡️ Definir PIN de Privacidade' : '🔒 Desbloquear Dados Sensíveis'}
            </h3>
            <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
              {pinMode === 'set'
                ? 'Define um código numérico (mín. 4 dígitos) para proteger documentos e fichas médicas. Deixa vazio para remover.'
                : 'Introduz o teu PIN para visualizar números de documentos, apólices e contactos SOS.'}
            </p>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              placeholder="••••"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              className="df-input w-full px-3 py-2.5 text-center text-lg font-mono tracking-widest"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPinModal(false)}
                className="df-input px-3 py-1.5 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white"
                style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
              >
                Confirmar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
