import React, { useState, useEffect } from 'react';
import {
  getSupabaseClient,
  getSupabaseConfig,
  saveSupabaseConfig,
  clearSupabaseConfig,
  applyMagicLinkIfPresent,
  buildMagicSetupUrl,
} from './lib/supabase';
import StageBuilder from './components/StageBuilder';
import CulturalStudio from './components/CulturalStudio';
import VaultAndStaysStudio from './components/VaultAndStaysStudio';
import TravelersAndAccessStudio from './components/TravelersAndAccessStudio';
import BudgetStudio from './components/BudgetStudio';

const APP_VERSION = '2.14.0';

applyMagicLinkIfPresent();

function MotoAtlasLogo({ size = 38 }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#12263D" stroke="#C5CCD4" strokeWidth="2" />
      <path
        d="M14 46V18h7l11 17 11-17h7v28h-6V29L32 46 20 29v17h-6z"
        fill="#C5CCD4"
      />
      <circle cx="50" cy="44" r="4.5" fill="#6BA5D8" />
    </svg>
  );
}

export default function App() {
  const [config, setConfig] = useState(() => getSupabaseConfig());
  const [urlInput, setUrlInput] = useState(() => getSupabaseConfig().url);
  const [keyInput, setKeyInput] = useState(() => getSupabaseConfig().key);

  const supabase = getSupabaseClient();

  const [session, setSession] = useState(null);
  const [loadingAuth, setLoadingAuth] = useState(Boolean(supabase));
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'signup' | 'reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authFeedback, setAuthFeedback] = useState(null);

  const [themeMode, setThemeMode] = useState(() => localStorage.getItem('ma_theme_mode') || 'light');
  const [navOrientation, setNavOrientation] = useState(() => localStorage.getItem('ma_nav_orientation') || 'horizontal');
  const [summaryLevel, setSummaryLevel] = useState(() => localStorage.getItem('ma_summary_level') || 'detailed');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));

  const [trips, setTrips] = useState([]);
  const [selectedTripId, setSelectedTripId] = useState(() => localStorage.getItem('ma_selected_trip') || '');
  const [deletingTrip, setDeletingTrip] = useState(false);
  const [showTripIntroEditor, setShowTripIntroEditor] = useState(false);
  const [tripTaglineInput, setTripTaglineInput] = useState('');
  const [tripIntroInput, setTripIntroInput] = useState('');
  const [savingTripIntro, setSavingTripIntro] = useState(false);

  // Garagem Multi-Mota do Organizador & Associação à Viagem (persistido localmente e sincronizado nos metadados da conta)
  const calcBikeMetrics = (b) => {
    const tank = Number(b?.tankCapacityLiters) || 20;
    const cons = Number(b?.avgConsumptionL100) || 5.2;
    const res = Number(b?.reserveKm) || 0;
    const margin = Number(b?.safetyMarginKm) || 0;
    const totalRangeKm = cons > 0 ? Math.round((tank / cons) * 100) : 300;
    const idealRefuelKm = Math.max(60, totalRangeKm - res - margin);
    return { totalRangeKm, idealRefuelKm };
  };

  const [garageState, setGarageState] = useState(() => {
    try {
      const savedV2 = JSON.parse(localStorage.getItem('ma_rider_garage_v2') || 'null');
      if (savedV2 && Array.isArray(savedV2.bikes) && savedV2.bikes.length > 0) {
        return {
          riderName: savedV2.riderName || '',
          bikes: savedV2.bikes,
          defaultBikeId: savedV2.defaultBikeId || savedV2.bikes[0].id,
          tripBikeMap: savedV2.tripBikeMap || {},
        };
      }
      // Migração automática da garagem v1 (mota única)
      const savedV1 = JSON.parse(localStorage.getItem('ma_rider_garage_v1') || 'null');
      if (savedV1 && typeof savedV1 === 'object') {
        const migratedBike = {
          id: 'bike-default-1',
          bikeBrand: savedV1.bikeBrand || '',
          bikeModel: savedV1.bikeModel || '',
          plate: '',
          tankCapacityLiters: Number(savedV1.tankCapacityLiters) || 20,
          avgConsumptionL100: Number(savedV1.avgConsumptionL100) || 5.2,
          reserveKm: Number(savedV1.reserveKm) || 55,
          safetyMarginKm: Number(savedV1.safetyMarginKm) || 20,
        };
        return {
          riderName: savedV1.riderName || '',
          bikes: [migratedBike],
          defaultBikeId: migratedBike.id,
          tripBikeMap: {},
        };
      }
    } catch (e) {}
    const initialBike = {
      id: 'bike-default-1',
      bikeBrand: '',
      bikeModel: '',
      plate: '',
      tankCapacityLiters: 20,
      avgConsumptionL100: 5.2,
      reserveKm: 55,
      safetyMarginKm: 20,
    };
    return {
      riderName: '',
      bikes: [initialBike],
      defaultBikeId: initialBike.id,
      tripBikeMap: {},
    };
  });

  const [editingBikeId, setEditingBikeId] = useState(() => garageState.bikes[0]?.id || 'bike-default-1');

  const activeTripBike = (() => {
    const mappedId = selectedTripId ? garageState.tripBikeMap?.[selectedTripId] : null;
    return (
      garageState.bikes.find((b) => b.id === mappedId) ||
      garageState.bikes.find((b) => b.id === garageState.defaultBikeId) ||
      garageState.bikes[0] || {
        id: 'bike-default-1',
        bikeBrand: '',
        bikeModel: '',
        plate: '',
        tankCapacityLiters: 20,
        avgConsumptionL100: 5.2,
        reserveKm: 55,
        safetyMarginKm: 20,
      }
    );
  })();

  const { totalRangeKm: totalBikeRangeKm, idealRefuelKm } = calcBikeMetrics(activeTripBike);

  // Objeto compatível com StageBuilder, BudgetStudio e impressões de roteiro
  const riderProfile = {
    riderName: garageState.riderName || '',
    bikeId: activeTripBike.id,
    bikeBrand: activeTripBike.bikeBrand || '',
    bikeModel: activeTripBike.bikeModel || '',
    modelName: `${activeTripBike.bikeBrand || ''} ${activeTripBike.bikeModel || ''}`.trim(),
    plate: activeTripBike.plate || '',
    tankCapacityLiters: Number(activeTripBike.tankCapacityLiters) || 20,
    tankLiters: Number(activeTripBike.tankCapacityLiters) || 20,
    avgConsumptionL100: Number(activeTripBike.avgConsumptionL100) || 5.2,
    reserveKm: Number(activeTripBike.reserveKm) || 55,
    safetyMarginKm: Number(activeTripBike.safetyMarginKm) || 20,
  };

  useEffect(() => {
    try {
      localStorage.setItem('ma_rider_garage_v2', JSON.stringify(garageState));
      localStorage.setItem(
        'ma_rider_garage_v1',
        JSON.stringify({
          ...riderProfile,
          totalBikeRangeKm,
          idealRefuelKm,
        })
      );
    } catch (e) {}
  }, [garageState, totalBikeRangeKm, idealRefuelKm]);

  // Carregar garagem do organizador a partir dos metadados do utilizador Supabase (se existir)
  useEffect(() => {
    const metaGarage = session?.user?.user_metadata?.motoatlas_garage_v2;
    if (metaGarage && Array.isArray(metaGarage.bikes) && metaGarage.bikes.length > 0) {
      setGarageState((prev) => ({
        ...prev,
        ...metaGarage,
      }));
      setEditingBikeId((prevId) =>
        metaGarage.bikes.some((b) => b.id === prevId) ? prevId : metaGarage.bikes[0].id
      );
      return;
    }
    const metaProfile = session?.user?.user_metadata?.motoatlas_rider_profile;
    if (metaProfile && typeof metaProfile === 'object') {
      setGarageState((prev) => {
        const first = prev.bikes[0] || { id: 'bike-default-1' };
        const updatedFirst = {
          ...first,
          bikeBrand: metaProfile.bikeBrand ?? first.bikeBrand,
          bikeModel: metaProfile.bikeModel ?? first.bikeModel,
          tankCapacityLiters: Number(metaProfile.tankCapacityLiters) || first.tankCapacityLiters || 20,
          avgConsumptionL100: Number(metaProfile.avgConsumptionL100) || first.avgConsumptionL100 || 5.2,
          reserveKm: Number(metaProfile.reserveKm) || first.reserveKm || 55,
          safetyMarginKm: Number(metaProfile.safetyMarginKm) || first.safetyMarginKm || 20,
        };
        return {
          ...prev,
          riderName: metaProfile.riderName || prev.riderName,
          bikes: [updatedFirst, ...prev.bikes.slice(1)],
        };
      });
    }
  }, [session?.user?.id]);

  function handleAddBikeToGarage() {
    const newId = `bike-${Date.now()}`;
    const newBike = {
      id: newId,
      bikeBrand: '',
      bikeModel: '',
      plate: '',
      tankCapacityLiters: 20,
      avgConsumptionL100: 5.2,
      reserveKm: 50,
      safetyMarginKm: 20,
    };
    setGarageState((prev) => ({
      ...prev,
      bikes: [...prev.bikes, newBike],
    }));
    setEditingBikeId(newId);
  }

  function handleUpdateGarageBike(bikeId, patch) {
    setGarageState((prev) => ({
      ...prev,
      bikes: prev.bikes.map((b) => (b.id === bikeId ? { ...b, ...patch } : b)),
    }));
  }

  function handleRemoveBikeFromGarage(bikeId) {
    if (garageState.bikes.length <= 1) {
      return alert('A garagem tem de manter pelo menos uma mota configurada.');
    }
    if (!confirm('Remover esta mota da tua garagem?')) return;
    setGarageState((prev) => {
      const remaining = prev.bikes.filter((b) => b.id !== bikeId);
      const nextDefault = prev.defaultBikeId === bikeId ? remaining[0].id : prev.defaultBikeId;
      const nextMap = { ...(prev.tripBikeMap || {}) };
      Object.keys(nextMap).forEach((tId) => {
        if (nextMap[tId] === bikeId) delete nextMap[tId];
      });
      if (editingBikeId === bikeId) setEditingBikeId(remaining[0].id);
      return {
        ...prev,
        bikes: remaining,
        defaultBikeId: nextDefault,
        tripBikeMap: nextMap,
      };
    });
  }

  function handleAssignBikeToCurrentTrip(bikeId) {
    if (!selectedTripId) return;
    setGarageState((prev) => ({
      ...prev,
      tripBikeMap: {
        ...(prev.tripBikeMap || {}),
        [selectedTripId]: bikeId,
      },
    }));
    const chosen = garageState.bikes.find((b) => b.id === bikeId);
    const { idealRefuelKm: nextRefuel } = calcBikeMetrics(chosen);
    const label = `${chosen?.bikeBrand || ''} ${chosen?.bikeModel || ''}`.trim() || 'Mota selecionada';
    showToast(`Mota "${label}" associada a esta viagem (abastecimento ideal: ${nextRefuel} km).`);
  }

  async function handleSaveRiderProfileToCloud(e) {
    e.preventDefault();
    try {
      localStorage.setItem('ma_rider_garage_v2', JSON.stringify(garageState));
      if (supabase && session?.user) {
        await supabase.auth.updateUser({
          data: {
            motoatlas_garage_v2: garageState,
            motoatlas_rider_profile: {
              ...riderProfile,
              totalBikeRangeKm,
              idealRefuelKm,
            },
          },
        });
      }
      showToast(`Garagem guardada! Mota da viagem atual: abastecer até aos ${idealRefuelKm} km.`);
    } catch (err) {
      showToast(`Guardado localmente! Limite ideal: ${idealRefuelKm} km.`);
    }
  }
  const [tripStats, setTripStats] = useState({
    stagesCount: 0,
    totalKm: 0,
    totalMinutes: 0,
    poisCount: 0,
    docsCount: 0,
    staysCount: 0,
  });
  const [integralRoadbookDoc, setIntegralRoadbookDoc] = useState(null);

  const [activeTab, setActiveTab] = useState('resumo');
  const [copiedLink, setCopiedLink] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [toastMsg, setToastMsg] = useState('');

  function showToast(text) {
    setToastMsg(text);
    setTimeout(() => setToastMsg(''), 3400);
  }

  useEffect(() => {
    localStorage.setItem('ma_theme_mode', themeMode);
    const root = document.documentElement;
    const metaTheme = document.getElementById('metaThemeColor');

    function applyResolvedTheme() {
      let resolved = themeMode;
      if (themeMode === 'auto') {
        resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
      root.setAttribute('data-theme', resolved);
      if (metaTheme) {
        metaTheme.setAttribute('content', resolved === 'dark' ? '#12263d' : '#ffffff');
      }
    }

    applyResolvedTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyResolvedTheme);
    return () => mq.removeEventListener('change', applyResolvedTheme);
  }, [themeMode]);

  useEffect(() => {
    localStorage.setItem('ma_nav_orientation', navOrientation);
  }, [navOrientation]);

  useEffect(() => {
    localStorage.setItem('ma_summary_level', summaryLevel);
  }, [summaryLevel]);

  function cycleThemeQuickly() {
    const order = ['dark', 'light', 'auto'];
    const next = order[(order.indexOf(themeMode) + 1) % order.length];
    setThemeMode(next);
    const labels = { dark: 'Tema Escuro (Moto)', light: 'Tema Claro', auto: 'Tema Automático (Sistema)' };
    showToast(labels[next]);
  }

  function toggleNavOrientation() {
    const next = navOrientation === 'horizontal' ? 'vertical' : 'horizontal';
    setNavOrientation(next);
    showToast(next === 'vertical' ? 'Barra de separadores na vertical (lateral)' : 'Barra de separadores na horizontal (topo)');
  }

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  async function handleInstallPwa() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  }

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }

  function handleCopyMagicLink() {
    const link = buildMagicSetupUrl();
    if (!link) return;
    navigator.clipboard.writeText(link).then(() => {
      setCopiedLink(true);
      showToast('Link rápido copiado! Abre-o no outro PC para ligar automaticamente.');
      setTimeout(() => setCopiedLink(false), 3000);
    });
  }

  useEffect(() => {
    if (!supabase) {
      setLoadingAuth(false);
      return;
    }
    supabase.auth.getSession().then(({ data: { session: current } }) => {
      setSession(current);
      setLoadingAuth(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });
    return () => subscription.unsubscribe();
  }, [config.url, config.key]);

  useEffect(() => {
    if (session && supabase) {
      loadTrips();
    }
  }, [session, config.url, config.key]);

  useEffect(() => {
    if (selectedTripId) {
      localStorage.setItem('ma_selected_trip', selectedTripId);
      if (session && supabase) loadTripStats(selectedTripId);
    } else {
      localStorage.removeItem('ma_selected_trip');
    }
  }, [selectedTripId, session]);

  async function loadTrips() {
    const { data, error } = await supabase
      .from('trips')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Erro ao carregar viagens:', error);
      return;
    }
    if (data) {
      setTrips(data);
      if (data.length > 0 && (!selectedTripId || !data.some((t) => t.id === selectedTripId))) {
        setSelectedTripId(data[0].id);
      } else if (data.length === 0) {
        setSelectedTripId('');
      }
    }
  }

  async function loadTripStats(tripId) {
    const [stRes, poiRes, docRes, stayRes, rbRes] = await Promise.all([
      supabase.from('stages').select('estimated_distance_km, estimated_duration_minutes').eq('trip_id', tripId),
      supabase.from('pois').select('id', { count: 'exact', head: true }).eq('trip_id', tripId),
      supabase.from('vault_documents').select('id', { count: 'exact', head: true }).eq('trip_id', tripId),
      supabase.from('accommodations').select('id', { count: 'exact', head: true }).eq('trip_id', tripId),
      supabase
        .from('vault_documents')
        .select('*')
        .eq('trip_id', tripId)
        .eq('doc_type', 'roadbook_pdf')
        .order('created_at', { ascending: false })
        .limit(1),
    ]);
    setIntegralRoadbookDoc((rbRes.data && rbRes.data[0]) || null);
    const stages = stRes.data || [];
    const totalKm = stages.reduce((acc, s) => acc + (Number(s.estimated_distance_km) || 0), 0);
    const totalMinutes = stages.reduce((acc, s) => acc + (Number(s.estimated_duration_minutes) || 0), 0);
    setTripStats({
      stagesCount: stages.length,
      totalKm: Math.round(totalKm * 10) / 10,
      totalMinutes,
      poisCount: poiRes.count || 0,
      docsCount: docRes.count || 0,
      staysCount: stayRes.count || 0,
    });
  }

  function handleSaveApiConfig(e) {
    e.preventDefault();
    if (!urlInput.trim().startsWith('http')) {
      return alert('O URL do Supabase tem de começar por https://');
    }
    saveSupabaseConfig(urlInput, keyInput);
    setConfig(getSupabaseConfig());
  }

  function handleResetApiConfig() {
    clearSupabaseConfig();
    setUrlInput('');
    setKeyInput('');
    setConfig(getSupabaseConfig());
    setSession(null);
  }

  async function handleLogin(e) {
    e.preventDefault();
    setAuthSubmitting(true);
    setAuthFeedback(null);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (authMode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
      } else if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
        if (!data?.session) {
          setAuthFeedback({
            type: 'success',
            text: 'Conta criada! Confirma o email enviado para ativares o acesso.',
          });
          setAuthMode('login');
        }
      } else if (authMode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: window.location.origin + window.location.pathname,
        });
        if (error) throw error;
        setAuthFeedback({
          type: 'success',
          text: 'Link de recuperação enviado para o teu email.',
        });
        setAuthMode('login');
      }
    } catch (err) {
      setAuthFeedback({
        type: 'error',
        text:
          err.message === 'Invalid login credentials'
            ? 'Email ou palavra-passe incorretos.'
            : err.message,
      });
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleCreateTrip() {
    const title = prompt('Nome da nova viagem (ex: Rota da Andaluzia 2026):');
    if (!title || !title.trim()) return;
    const { data, error } = await supabase
      .from('trips')
      .insert([
        {
          user_id: session.user.id,
          title: title.trim(),
          trip_type: 'motorcycle',
          status: 'planning',
        },
      ])
      .select()
      .single();

    if (error) {
      alert('Erro ao criar viagem: ' + error.message);
    } else if (data) {
      setTrips([data, ...trips]);
      setSelectedTripId(data.id);
      showToast(`Viagem "${data.title}" criada!`);
    }
  }

  async function handleDeleteCurrentTrip() {
    const current = trips.find((t) => t.id === selectedTripId);
    if (!current) return;

    const firstConfirm = confirm(
      `Tens a certeza que queres APAGAR permanentemente a viagem "${current.title}" e todas as suas etapas, fichas culturais, bilhetes e alojamentos?`
    );
    if (!firstConfirm) return;

    setDeletingTrip(true);
    try {
      const { data: docs } = await supabase
        .from('vault_documents')
        .select('storage_path')
        .eq('trip_id', current.id);

      const pathsToRemove = (docs || []).map((d) => d.storage_path).filter(Boolean);
      if (pathsToRemove.length > 0) {
        await supabase.storage.from('mototour-vault').remove(pathsToRemove);
      }

      const { data: stageRows } = await supabase.from('stages').select('id').eq('trip_id', current.id);
      const stageIds = (stageRows || []).map((s) => s.id);
      if (stageIds.length > 0) {
        await supabase.from('route_waypoints').delete().in('stage_id', stageIds);
      }
      await Promise.all([
        supabase.from('stages').delete().eq('trip_id', current.id),
        supabase.from('pois').delete().eq('trip_id', current.id),
        supabase.from('vault_documents').delete().eq('trip_id', current.id),
        supabase.from('accommodations').delete().eq('trip_id', current.id),
        supabase.from('trip_travelers').delete().eq('trip_id', current.id),
        supabase.from('trip_budget_items').delete().eq('trip_id', current.id),
        supabase.from('trip_budget_settings').delete().eq('trip_id', current.id),
      ]);

      const { error } = await supabase.from('trips').delete().eq('id', current.id);
      if (error) throw error;

      const remaining = trips.filter((t) => t.id !== current.id);
      setTrips(remaining);
      setSelectedTripId(remaining.length > 0 ? remaining[0].id : '');
      showToast(`Viagem "${current.title}" apagada com sucesso.`);
    } catch (err) {
      alert('Erro ao apagar viagem: ' + (err.message || err));
    } finally {
      setDeletingTrip(false);
    }
  }

  function stepTrip(delta) {
    if (trips.length <= 1) return;
    const idx = trips.findIndex((t) => t.id === selectedTripId);
    if (idx === -1) return;
    const nextIdx = (idx + delta + trips.length) % trips.length;
    setSelectedTripId(trips[nextIdx].id);
  }

  const selectedTrip = trips.find((t) => t.id === selectedTripId) || null;

  useEffect(() => {
    setTripTaglineInput(selectedTrip?.tagline || '');
    setTripIntroInput(selectedTrip?.intro_narrative || '');
  }, [selectedTrip?.id, selectedTrip?.tagline, selectedTrip?.intro_narrative]);

  async function handleSaveTripIntro(e) {
    e.preventDefault();
    if (!selectedTrip || !supabase) return;
    setSavingTripIntro(true);
    try {
      const payload = {
        tagline: tripTaglineInput.trim() || null,
        intro_narrative: tripIntroInput.trim() || null,
      };
      const { error } = await supabase
        .from('trips')
        .update(payload)
        .eq('id', selectedTrip.id);
      if (error) throw error;

      setTrips((prev) =>
        prev.map((t) => (t.id === selectedTrip.id ? { ...t, ...payload } : t))
      );
      showToast('Texto introdutório da viagem guardado!');
    } catch (err) {
      alert('Erro ao guardar texto introdutório: ' + (err.message || err));
    } finally {
      setSavingTripIntro(false);
    }
  }
  const totalHours = Math.floor(tripStats.totalMinutes / 60);
  const remMins = tripStats.totalMinutes % 60;

  if (!supabase) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5">
        <form onSubmit={handleSaveApiConfig} className="df-card p-7 w-full max-w-md space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <MotoAtlasLogo size={42} />
              <div>
                <h1 className="text-xl font-extrabold tracking-tight">
                  MotoAtlas<span style={{ color: 'var(--accent-bright)' }}>Studio</span>
                </h1>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  O teu roteiro, sob controlo.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={cycleThemeQuickly}
              className="df-input px-2.5 py-1.5 text-sm"
              title="Alternar tema Claro / Escuro"
            >
              {themeMode === 'light' ? '☀️' : themeMode === 'dark' ? '🌙' : '🌓'}
            </button>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
            Introduz o endereço e a chave pública do teu projeto Supabase uma única vez neste navegador (ou abre o Link Rápido gerado no outro computador).
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1">Supabase Project URL</label>
            <input
              type="url"
              required
              placeholder="https://xxxxxx.supabase.co"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Supabase Anon Public Key</label>
            <input
              type="text"
              required
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow transition"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            Guardar e Ligar ao Supabase
          </button>
          <p className="text-center text-[11px] font-mono opacity-55 m-0" style={{ color: 'var(--muted)' }}>
            MotoAtlas Studio · v{APP_VERSION}
          </p>
        </form>
      </div>
    );
  }

  if (loadingAuth) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3">
        <MotoAtlasLogo size={54} />
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          A carregar o teu workspace...
        </p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5">
        <form onSubmit={handleLogin} className="df-card p-7 w-full max-w-md space-y-4">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <MotoAtlasLogo size={40} />
              <div>
                <h1 className="text-xl font-extrabold tracking-tight">
                  MotoAtlas<span style={{ color: 'var(--accent-bright)' }}>Studio</span>
                </h1>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  Acesso protegido • Login &amp; Password
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cycleThemeQuickly}
                className="df-input px-2.5 py-1.5 text-sm"
                title="Alternar tema"
              >
                {themeMode === 'light' ? '☀️' : themeMode === 'dark' ? '🌙' : '🌓'}
              </button>
              {!config.isFromEnv && (
                <button
                  type="button"
                  onClick={handleResetApiConfig}
                  className="text-xs underline"
                  style={{ color: 'var(--muted)' }}
                >
                  API
                </button>
              )}
            </div>
          </div>

          <div
            className="grid grid-cols-2 p-1 rounded-xl border text-xs font-semibold"
            style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
          >
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setAuthFeedback(null);
              }}
              className={`py-1.5 rounded-lg transition ${authMode === 'login' ? 'text-white' : ''}`}
              style={authMode === 'login' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
            >
              🔐 Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signup');
                setAuthFeedback(null);
              }}
              className={`py-1.5 rounded-lg transition ${authMode === 'signup' ? 'text-white' : ''}`}
              style={authMode === 'signup' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
            >
              ✨ Criar Conta
            </button>
          </div>

          {authFeedback && (
            <div
              className="p-3 rounded-xl text-xs font-medium border"
              style={
                authFeedback.type === 'success'
                  ? { background: 'rgba(16,185,129,0.12)', borderColor: 'var(--good)', color: 'var(--good)' }
                  : { background: 'rgba(239,68,68,0.12)', borderColor: 'var(--red)', color: 'var(--red)' }
              }
            >
              {authFeedback.type === 'success' ? '✅ ' : '⚠️ '}
              {authFeedback.text}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="organizador@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>

          {authMode !== 'reset' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold">Palavra-passe</label>
                {authMode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('reset');
                      setAuthFeedback(null);
                    }}
                    className="text-[11px] underline"
                    style={{ color: 'var(--accent-bright)' }}
                  >
                    Recuperar password
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={6}
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="df-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={authSubmitting}
            className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow transition disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {authSubmitting
              ? 'A autenticar...'
              : authMode === 'login'
              ? 'Entrar no Studio'
              : authMode === 'signup'
              ? 'Criar Conta de Organizador'
              : 'Enviar Email de Recuperação'}
          </button>

          {authMode === 'reset' && (
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setAuthFeedback(null);
              }}
              className="w-full text-xs underline"
              style={{ color: 'var(--muted)' }}
            >
              ← Voltar ao login
            </button>
          )}

          <p className="text-center text-[11px] font-mono opacity-55 m-0" style={{ color: 'var(--muted)' }}>
            MotoAtlas Studio · v{APP_VERSION}
          </p>
        </form>
      </div>
    );
  }

  const navItems = [
    { id: 'resumo', icon: '🗺️', label: 'Etapas & Mapa', shortLabel: 'Etapas', hint: 'Traçado GPX/KMZ, paragens e roteiros a pé', mobilePrimary: true },
    { id: 'cultural', icon: '🏛️', label: 'Fichas IA', shortLabel: 'Cultura', hint: 'Monumentos e pontos de interesse', mobilePrimary: true },
    { id: 'vault', icon: '🎟️', label: 'Cofre & Hotéis', shortLabel: 'Cofre', hint: 'Bilhetes, QR e alojamentos', mobilePrimary: true },
    { id: 'orcamento', icon: '💶', label: 'Orçamento', shortLabel: 'Orçamento', hint: 'Combustível, estadias e custos por mota/grupo', mobilePrimary: false },
    { id: 'comitiva', icon: '👥', label: 'Comitiva & Convites', shortLabel: 'Comitiva', hint: 'Viajantes, motas, SOS e convites Road/Tour', mobilePrimary: false },
    { id: 'dados', icon: '⚙️', label: 'Dados & Garagem', shortLabel: 'Garagem', hint: 'Garagem de motas, tema e sincronização', mobilePrimary: false },
  ];

  const isVerticalNav = navOrientation === 'vertical';

  return (
    <div className="min-h-screen flex flex-col pb-16 md:pb-0">
      <header className="df2-header sticky top-0 z-30">
        <div className={`${isFullscreen || isVerticalNav ? 'max-w-full px-5' : 'max-w-7xl px-5'} mx-auto py-3.5 flex items-center justify-between gap-3`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="df2-brandmark">
              <MotoAtlasLogo size={38} />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold tracking-tight leading-none text-white truncate">
                MotoAtlas<span style={{ color: '#e1c58f' }}>Studio</span>
              </h1>
              <p className="text-[11.5px] truncate mt-1 m-0" style={{ color: '#d6e2ee' }}>
                O teu roteiro, sob controlo.
              </p>
            </div>
          </div>

          {!isVerticalNav && (
            <nav
              aria-label="Navegação principal"
              className="hidden md:flex items-center gap-1.5 flex-wrap"
            >
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition"
                    style={
                      active
                        ? { background: '#e1c58f', color: '#11253c', border: '1px solid #e1c58f' }
                        : {
                            background: 'rgba(255, 255, 255, 0.08)',
                            color: '#e2ebf5',
                            border: '1px solid rgba(255, 255, 255, 0.16)',
                          }
                    }
                  >
                    <span>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleNavOrientation}
              className="df2-header-btn hidden md:flex px-2.5 h-8 items-center gap-1.5 text-xs font-semibold"
              title="Alternar barra de separadores entre Horizontal (Topo) e Vertical (Lateral)"
              aria-label="Alternar orientação dos separadores"
            >
              <span>{isVerticalNav ? '◫' : '☰'}</span>
              <span className="hidden xl:inline">{isVerticalNav ? 'Topo' : 'Lateral'}</span>
            </button>

            <button
              type="button"
              onClick={cycleThemeQuickly}
              className="df2-header-btn w-8 h-8 flex items-center justify-center text-sm"
              title="Alternar tema (Claro / Escuro / Automático)"
              aria-label="Alternar tema"
            >
              {themeMode === 'light' ? '☀️' : themeMode === 'dark' ? '🌙' : '🌓'}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="df2-header-btn hidden sm:flex w-8 h-8 items-center justify-center text-sm"
              title="Alternar Ecrã Inteiro"
              aria-label="Alternar ecrã inteiro"
            >
              {isFullscreen ? '🗗' : '⛶'}
            </button>

            <button
              type="button"
              onClick={handleCopyMagicLink}
              className="df2-header-btn hidden sm:flex px-2.5 h-8 items-center gap-1.5 text-xs font-semibold"
              title="Copiar link rápido para sincronizar outro PC"
            >
              <span>{copiedLink ? '✅' : '🔗'}</span>
              <span>{copiedLink ? 'Copiado' : 'Sync PC'}</span>
            </button>

            <span
              className="df2-version-badge"
              title={`Ligado como ${session.user.email} · v${APP_VERSION}`}
            >
              ● Cloud
            </span>

            <button
              type="button"
              onClick={() => supabase.auth.signOut()}
              className="df2-header-btn px-2.5 h-8 flex items-center gap-1 text-xs font-semibold"
              title={`Terminar sessão (${session.user.email})`}
            >
              <span>🚪</span>
              <span className="hidden lg:inline">Sair</span>
            </button>
          </div>
        </div>
      </header>

      {/* Barra de Navegação Inferior Mobile (< 768px) estilo DuoFin 2 */}
      <div
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t px-2 py-1.5 flex items-center justify-around shadow-lg"
        style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
      >
        {navItems
          .filter((item) => item.mobilePrimary)
          .map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMoreOpen(false);
                }}
                className="flex-1 flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-bold transition"
                style={
                  active
                    ? { background: 'var(--surface-hover)', color: 'var(--accent)' }
                    : { color: 'var(--muted)' }
                }
              >
                <span className="text-base leading-tight">{item.icon}</span>
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        <button
          type="button"
          onClick={() => setMobileMoreOpen(!mobileMoreOpen)}
          className="flex-1 flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-bold transition"
          style={
            mobileMoreOpen || activeTab === 'orcamento' || activeTab === 'comitiva' || activeTab === 'dados'
              ? { background: 'var(--surface-hover)', color: 'var(--accent)' }
              : { color: 'var(--muted)' }
          }
        >
          <span className="text-base leading-tight">☰</span>
          <span>Mais</span>
        </button>
      </div>

      {/* Gaveta deslizante Mobile "Mais" estilo DuoFin 2 */}
      {mobileMoreOpen && (
        <>
          <div
            onClick={() => setMobileMoreOpen(false)}
            className="md:hidden fixed inset-0 z-40"
            style={{ background: 'rgba(9, 18, 29, 0.55)', backdropFilter: 'blur(2px)' }}
          />
          <aside
            aria-label="Mais secções"
            className="md:hidden fixed left-0 right-0 bottom-14 z-50 border-t rounded-t-2xl p-4 shadow-2xl space-y-3"
            style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
          >
            <div className="w-10 h-1 rounded-full mx-auto" style={{ background: 'var(--line)' }} />
            <div className="flex items-center justify-between">
              <strong className="text-sm">Mais ferramentas</strong>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="df-input px-2.5 py-1 text-xs font-bold"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {navItems
                .filter((item) => !item.mobilePrimary)
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className="df-input p-3 flex items-center gap-2.5 text-left text-xs font-bold"
                  >
                    <span className="text-lg">{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
            </div>
          </aside>
        </>
      )}

      <div className="flex flex-1 min-h-0">
        {isVerticalNav && (
          <aside
            aria-label="Navegação lateral"
            className="hidden md:flex w-60 shrink-0 border-r p-4 flex-col justify-between gap-4"
            style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
          >
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider px-2.5 pb-1" style={{ color: 'var(--muted)' }}>
                Ferramentas Studio
              </div>
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full text-left flex items-start gap-2.5 px-3 py-2.5 rounded-xl transition ${
                      active ? 'text-white shadow-sm' : 'hover:opacity-90'
                    }`}
                    style={
                      active
                        ? { background: 'linear-gradient(135deg, #11253c, #1e4466)' }
                        : { color: 'var(--text)' }
                    }
                  >
                    <span className="text-base leading-none mt-0.5">{item.icon}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold leading-tight">{item.label}</div>
                      <div
                        className="text-[10.5px] leading-tight mt-0.5 truncate"
                        style={{ color: active ? 'rgba(255,255,255,0.82)' : 'var(--muted)' }}
                      >
                        {item.hint}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--line)' }}>
              <button
                type="button"
                onClick={toggleNavOrientation}
                className="df-input w-full px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <span>⇄</span>
                <span>Mudar para barra horizontal</span>
              </button>
              <div className="text-center text-[11px] font-mono opacity-60" style={{ color: 'var(--muted)' }}>
                MotoAtlas Studio · v{APP_VERSION}
              </div>
            </div>
          </aside>
        )}

        <main className={`${isFullscreen || isVerticalNav ? 'max-w-full px-5' : 'max-w-7xl px-5'} w-full mx-auto py-4 space-y-4 flex-1 min-w-0`}>
          {/* Barra de Contexto da Viagem + Controlo Segmentado Básico / Detalhado */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <b className="text-base sm:text-lg truncate">
                  {selectedTrip ? selectedTrip.title : 'Nenhuma viagem selecionada'}
                </b>
                {selectedTrip && (
                  <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                    • {tripStats.stagesCount} etapas • {tripStats.totalKm} km ({totalHours}h {remMins}m)
                  </span>
                )}
              </div>
              {selectedTrip && summaryLevel === 'detailed' && selectedTrip.tagline && (
                <div className="text-xs italic mt-0.5 truncate" style={{ color: 'var(--accent-bright)' }}>
                  “{selectedTrip.tagline}”
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap justify-end">
              {selectedTripId && (
                <div className="df2-segmented" role="group" aria-label="Nível de detalhe da vista">
                  <button
                    type="button"
                    onClick={() => setSummaryLevel('basic')}
                    className={`df2-seg-btn ${summaryLevel === 'basic' ? 'active' : ''}`}
                    aria-pressed={summaryLevel === 'basic'}
                  >
                    Básico
                  </button>
                  <button
                    type="button"
                    onClick={() => setSummaryLevel('detailed')}
                    className={`df2-seg-btn ${summaryLevel === 'detailed' ? 'active' : ''}`}
                    aria-pressed={summaryLevel === 'detailed'}
                  >
                    Detalhado
                  </button>
                </div>
              )}

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => stepTrip(1)}
                  className="df-input w-8 h-8 flex items-center justify-center font-bold"
                  title="Viagem anterior"
                >
                  ‹
                </button>
                <select
                  value={selectedTripId}
                  onChange={(e) => setSelectedTripId(e.target.value)}
                  aria-label="Selecionar viagem"
                  className="df-input px-3 h-8 text-xs sm:text-sm font-semibold min-w-[175px] max-w-[260px]"
                >
                  {trips.length === 0 && <option value="">Sem viagens criadas</option>}
                  {trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => stepTrip(-1)}
                  className="df-input w-8 h-8 flex items-center justify-center font-bold"
                  title="Viagem seguinte"
                >
                  ›
                </button>
                <button
                  type="button"
                  onClick={handleCreateTrip}
                  className="px-3 h-8 rounded-xl text-xs font-bold text-white shadow-sm transition"
                  style={{ background: 'linear-gradient(135deg, #11253c, #1e4466)' }}
                >
                  + Nova viagem
                </button>
                {selectedTrip && (
                  <button
                    type="button"
                    onClick={() => setShowTripIntroEditor(!showTripIntroEditor)}
                    title="Editar texto introdutório geral da viagem para o roteiro impresso e MotoAtlas Tour"
                    className="df-input px-2.5 h-8 flex items-center gap-1.5 text-xs font-semibold transition hover:opacity-90"
                    style={
                      showTripIntroEditor || selectedTrip.intro_narrative
                        ? { borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                        : undefined
                    }
                  >
                    <span>📖</span>
                    <span>
                      {selectedTrip.intro_narrative ? 'Intro Viagem ✎' : '+ Intro Viagem'}
                    </span>
                  </button>
                )}
                {selectedTrip && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (integralRoadbookDoc?.storage_path && supabase) {
                        const { data } = await supabase.storage
                          .from('mototour-vault')
                          .createSignedUrl(integralRoadbookDoc.storage_path, 3600);
                        if (data?.signedUrl) {
                          window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
                          return;
                        }
                      }
                      setActiveTab('cofre');
                    }}
                    title={
                      integralRoadbookDoc
                        ? `Abrir Roadbook Integral PDF: ${integralRoadbookDoc.title}`
                        : 'Anexar versão integral do Roadbook em PDF na viagem'
                    }
                    className="df-input px-2.5 h-8 flex items-center gap-1.5 text-xs font-semibold transition hover:opacity-90"
                    style={
                      integralRoadbookDoc
                        ? { borderColor: 'var(--gold)', color: 'var(--gold)' }
                        : undefined
                    }
                  >
                    <span>📘</span>
                    <span>
                      {integralRoadbookDoc ? 'Roadbook PDF ✓' : '+ Roadbook PDF'}
                    </span>
                  </button>
                )}
                {selectedTrip && (
                  <button
                    type="button"
                    disabled={deletingTrip}
                    onClick={handleDeleteCurrentTrip}
                    title="Apagar viagem selecionada"
                    className="df-input px-2.5 h-8 flex items-center gap-1 text-xs font-semibold transition hover:opacity-85 disabled:opacity-50"
                    style={{ borderColor: 'rgba(181, 71, 71, 0.45)', color: 'var(--red)' }}
                  >
                    <span>🗑️</span>
                    <span className="hidden sm:inline">{deletingTrip ? 'A apagar...' : 'Apagar'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Editor do Texto Introdutório da Viagem (Roteiro Impresso & MotoAtlas Tour) */}
          {selectedTrip && showTripIntroEditor && (
            <form
              onSubmit={handleSaveTripIntro}
              className="p-4 rounded-2xl border space-y-3"
              style={{ background: 'var(--surface-2)', borderColor: 'var(--accent-bright)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold m-0 flex items-center gap-1.5">
                    <span>📖</span>
                    <span>Texto Introdutório da Viagem (Capa do Roteiro &amp; MotoAtlas Tour)</span>
                  </h3>
                  <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
                    Apresentação geral da expedição, espírito da rota e notas de abertura para os participantes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTripIntroEditor(false)}
                  className="df-input px-2.5 py-1 text-xs font-semibold"
                >
                  ▴ Fechar
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Subtítulo / Lema da Expedição (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Pelas serras, vales e cidades históricas do sul peninsular"
                  value={tripTaglineInput}
                  onChange={(e) => setTripTaglineInput(e.target.value)}
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold">
                    Texto Introdutório da Viagem
                  </label>
                  <span className="text-[10.5px] font-mono" style={{ color: 'var(--muted)' }}>
                    {tripIntroInput.trim() ? `${tripIntroInput.trim().split(/\s+/).length} palavras` : '0 palavras'} • {tripIntroInput.length} car.
                  </span>
                </div>
                <textarea
                  rows={5}
                  placeholder="Escreve aqui o texto de abertura que figurará no início do roteiro impresso e no ecrã inicial do MotoAtlas Tour..."
                  value={tripIntroInput}
                  onChange={(e) => setTripIntroInput(e.target.value)}
                  className="df-input w-full px-3 py-2 text-xs leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="submit"
                  disabled={savingTripIntro}
                  className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white shadow-sm disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
                >
                  {savingTripIntro ? 'A guardar...' : '💾 Guardar Texto Introdutório da Viagem'}
                </button>
              </div>
            </form>
          )}

          {/* Cartões KPI estilo DuoFin 2 (ocultos no modo Básico para dar 100% de ecrã ao mapa/editor) */}
          {selectedTripId && summaryLevel === 'detailed' && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="df2-stat df2-stat-bal p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                    Distância total
                  </span>
                  <span className="text-sm">🏍️</span>
                </div>
                <b className="block text-xl font-extrabold mt-0.5" style={{ color: 'var(--accent-bright)' }}>
                  {tripStats.totalKm} km
                </b>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                  Tempo estimado: {totalHours}h {remMins}m
                </div>
              </div>

              <div className="df2-stat df2-stat-inc p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                    Etapas planeadas
                  </span>
                  <span className="text-sm">🗺️</span>
                </div>
                <b className="block text-xl font-extrabold mt-0.5">
                  {tripStats.stagesCount}
                </b>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                  Média {tripStats.stagesCount > 0 ? Math.round(tripStats.totalKm / tripStats.stagesCount) : 0} km / dia
                </div>
              </div>

              <div className="df2-stat df2-stat-sav p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                    Fichas culturais
                  </span>
                  <span className="text-sm">🏛️</span>
                </div>
                <b className="block text-xl font-extrabold mt-0.5" style={{ color: 'var(--good)' }}>
                  {tripStats.poisCount}
                </b>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                  Monumentos e pontos de interesse
                </div>
              </div>

              <div className="df2-stat df2-stat-warn p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                    Cofre &amp; Hotéis
                  </span>
                  <span className="text-sm">🎟️</span>
                </div>
                <b className="block text-xl font-extrabold mt-0.5">
                  {tripStats.docsCount + tripStats.staysCount}
                </b>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                  {tripStats.docsCount} bilhetes • {tripStats.staysCount} dormidas
                </div>
              </div>
            </div>
          )}

          {activeTab === 'dados' ? (
            <div className="space-y-4">
              {/* Garagem do Organizador (Multi-Mota) & Associação à Viagem */}
              <form onSubmit={handleSaveRiderProfileToCloud} className="df-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold m-0 flex items-center gap-2">
                      <span>🏍️</span>
                      <span>A Minha Garagem &amp; Mota do Organizador</span>
                    </h2>
                    <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
                      Gere as tuas motas e associa apenas uma à viagem atual. A autonomia dessa mota determina os alertas de abastecimento e cálculos de combustível das etapas.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddBikeToGarage}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-white shadow-sm transition hover:opacity-90"
                    style={{ background: 'linear-gradient(135deg, #11253c, #1e4466)' }}
                  >
                    + Adicionar Mota à Garagem
                  </button>
                </div>

                {/* Identificação do Organizador + Associação Rápida à Viagem Atual */}
                <div
                  className="p-3.5 rounded-xl border grid grid-cols-1 md:grid-cols-2 gap-3 items-end"
                  style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
                >
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nome do Organizador / Road Captain</label>
                    <input
                      type="text"
                      placeholder="Ex.: António Silva"
                      value={garageState.riderName}
                      onChange={(e) => setGarageState({ ...garageState, riderName: e.target.value })}
                      className="df-input w-full px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Mota do Organizador na viagem: <span style={{ color: 'var(--accent-bright)' }}>{selectedTrip ? selectedTrip.title : 'Nenhuma viagem'}</span>
                    </label>
                    <select
                      disabled={!selectedTripId}
                      value={activeTripBike.id}
                      onChange={(e) => handleAssignBikeToCurrentTrip(e.target.value)}
                      className="df-input w-full px-3 py-2 text-xs font-semibold"
                    >
                      {garageState.bikes.map((b, idx) => {
                        const m = calcBikeMetrics(b);
                        const label = `${b.bikeBrand || ''} ${b.bikeModel || ''}`.trim() || `Mota #${idx + 1}`;
                        return (
                          <option key={b.id} value={b.id}>
                            🏍️ {label}{b.plate ? ` (${b.plate})` : ''} — Abastecer até {m.idealRefuelKm} km (Total {m.totalRangeKm} km)
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                {/* Grelha de Motas na Garagem */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {garageState.bikes.map((bike, idx) => {
                    const metrics = calcBikeMetrics(bike);
                    const isAssignedToTrip = selectedTripId && activeTripBike.id === bike.id;
                    const isEditingThis = editingBikeId === bike.id;
                    const titleLabel = `${bike.bikeBrand || ''} ${bike.bikeModel || ''}`.trim() || `Mota #${idx + 1}`;

                    return (
                      <div
                        key={bike.id}
                        onClick={() => setEditingBikeId(bike.id)}
                        className="p-3.5 rounded-2xl border cursor-pointer transition space-y-2"
                        style={{
                          background: isAssignedToTrip ? 'rgba(16, 185, 129, 0.06)' : 'var(--surface)',
                          borderColor: isAssignedToTrip
                            ? 'var(--good)'
                            : isEditingThis
                            ? 'var(--accent-bright)'
                            : 'var(--line)',
                          borderWidth: isAssignedToTrip || isEditingThis ? '2px' : '1px',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold truncate flex items-center gap-1.5">
                              <span>🏍️</span>
                              <span>{titleLabel}</span>
                            </div>
                            <div className="text-[11px] font-mono mt-0.5" style={{ color: 'var(--muted)' }}>
                              {bike.plate ? `Matrícula: ${bike.plate} • ` : ''}
                              Depósito {bike.tankCapacityLiters}L • {bike.avgConsumptionL100} L/100km
                            </div>
                          </div>
                          {isAssignedToTrip && (
                            <span
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                              style={{ background: 'rgba(16, 185, 129, 0.16)', color: 'var(--good)' }}
                            >
                              ✓ Nesta Viagem
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-1 border-t" style={{ borderColor: 'var(--line)' }}>
                          <span>
                            ⛽ Ideal: <b style={{ color: 'var(--good)' }}>{metrics.idealRefuelKm} km</b>{' '}
                            <span style={{ color: 'var(--muted)' }}>(Máx. {metrics.totalRangeKm} km)</span>
                          </span>
                          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            {selectedTripId && !isAssignedToTrip && (
                              <button
                                type="button"
                                onClick={() => handleAssignBikeToCurrentTrip(bike.id)}
                                className="df-input px-2 py-0.5 text-[10.5px] font-semibold hover:opacity-85"
                                style={{ borderColor: 'var(--good)', color: 'var(--good)' }}
                              >
                                Usar nesta viagem
                              </button>
                            )}
                            {garageState.bikes.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveBikeFromGarage(bike.id)}
                                title="Remover mota da garagem"
                                className="df-input px-1.5 py-0.5 text-[10.5px] hover:opacity-85"
                                style={{ color: 'var(--red)' }}
                              >
                                🗑️
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Formulário de Edição da Mota Selecionada na Garagem */}
                {(() => {
                  const selectedEditBike =
                    garageState.bikes.find((b) => b.id === editingBikeId) || garageState.bikes[0];
                  if (!selectedEditBike) return null;
                  const editMetrics = calcBikeMetrics(selectedEditBike);
                  const editTitle =
                    `${selectedEditBike.bikeBrand || ''} ${selectedEditBike.bikeModel || ''}`.trim() || 'Mota selecionada';

                  return (
                    <div
                      className="p-4 rounded-2xl border space-y-3"
                      style={{ background: 'var(--surface-2)', borderColor: 'var(--accent-bright)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold flex items-center gap-1.5">
                          <span>🔧</span>
                          <span>Ficha Técnica &amp; Autonomia: {editTitle}</span>
                        </div>
                        <span
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                          style={{
                            background: 'rgba(16, 185, 129, 0.12)',
                            borderColor: 'var(--good)',
                            color: 'var(--good)',
                          }}
                        >
                          ⛽ Abastecer até aos {editMetrics.idealRefuelKm} km (Total: {editMetrics.totalRangeKm} km)
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-semibold mb-1">Marca da Mota</label>
                          <input
                            type="text"
                            placeholder="Ex.: BMW, Honda, Yamaha, Triumph..."
                            value={selectedEditBike.bikeBrand}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, { bikeBrand: e.target.value })
                            }
                            className="df-input w-full px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">Modelo / Cilindrada</label>
                          <input
                            type="text"
                            placeholder="Ex.: NT1100 / R 1250 GS Adventure"
                            value={selectedEditBike.bikeModel}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, { bikeModel: e.target.value })
                            }
                            className="df-input w-full px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">Matrícula / Identificação (opcional)</label>
                          <input
                            type="text"
                            placeholder="Ex.: AA-00-BB"
                            value={selectedEditBike.plate || ''}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, { plate: e.target.value.toUpperCase() })
                            }
                            className="df-input w-full px-3 py-2 text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-xs font-semibold mb-1">Capacidade Depósito (L)</label>
                          <input
                            type="number"
                            step="0.5"
                            min="5"
                            max="60"
                            value={selectedEditBike.tankCapacityLiters}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, {
                                tankCapacityLiters: parseFloat(e.target.value) || 0,
                              })
                            }
                            className="df-input w-full px-3 py-2 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">Consumo Médio (L/100 km)</label>
                          <input
                            type="number"
                            step="0.1"
                            min="1.5"
                            max="20"
                            value={selectedEditBike.avgConsumptionL100}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, {
                                avgConsumptionL100: parseFloat(e.target.value) || 0,
                              })
                            }
                            className="df-input w-full px-3 py-2 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">Km Possíveis na Reserva</label>
                          <input
                            type="number"
                            step="5"
                            min="0"
                            max="200"
                            value={selectedEditBike.reserveKm}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, {
                                reserveKm: parseInt(e.target.value, 10) || 0,
                              })
                            }
                            className="df-input w-full px-3 py-2 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">Margem Extra Segurança (km)</label>
                          <input
                            type="number"
                            step="5"
                            min="0"
                            max="150"
                            value={selectedEditBike.safetyMarginKm}
                            onChange={(e) =>
                              handleUpdateGarageBike(selectedEditBike.id, {
                                safetyMarginKm: parseInt(e.target.value, 10) || 0,
                              })
                            }
                            className="df-input w-full px-3 py-2 text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                        <div style={{ color: 'var(--muted)' }}>
                          Sempre que um troço de etapa da viagem associada ultrapassar <b>{idealRefuelKm} km</b> sem paragem ⛽, o planeador emitirá alerta automático de abastecimento.
                        </div>
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm shrink-0"
                          style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
                        >
                          💾 Guardar Garagem na Cloud
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </form>

              <div className="df-card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold m-0">🎨 Aparência &amp; Disposição (Estilo DuoFin 2)</h2>
                  <span className="df-pill">Local</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Tema da interface</label>
                    <select
                      value={themeMode}
                      onChange={(e) => setThemeMode(e.target.value)}
                      className="df-input w-full px-3 py-2.5 text-sm"
                    >
                      <option value="light">Claro (Estilo DuoFin 2)</option>
                      <option value="dark">Escuro (Noturno)</option>
                      <option value="auto">Automático (Seguir o Windows)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Nível de detalhe no topo</label>
                    <select
                      value={summaryLevel}
                      onChange={(e) => setSummaryLevel(e.target.value)}
                      className="df-input w-full px-3 py-2.5 text-sm"
                    >
                      <option value="detailed">Detalhado (Com cartões KPI)</option>
                      <option value="basic">Básico (Compacto — mais espaço para o mapa)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Orientação da barra de separadores</label>
                    <select
                      value={navOrientation}
                      onChange={(e) => setNavOrientation(e.target.value)}
                      className="df-input w-full px-3 py-2.5 text-sm"
                    >
                      <option value="horizontal">Horizontal (Barra superior)</option>
                      <option value="vertical">Vertical (Painel lateral esquerdo)</option>
                    </select>
                  </div>
                </div>
                <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                  Estas preferências ficam guardadas neste computador e aplicam-se de imediato.
                </p>
              </div>

              <div className="df-card p-5 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h2 className="text-base font-bold m-0">☁️ Sincronização &amp; Mobilidade entre PCs</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                      Sessão ativa: <b>{session.user.email}</b> · <span className="font-mono">v{APP_VERSION}</span>
                    </p>
                  </div>
                  <span className="df-pill" style={{ color: 'var(--good)' }}>● Sincronizado</span>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={handleCopyMagicLink}
                    className="px-4 py-2 rounded-xl text-sm font-semibold text-white transition"
                    style={{ background: 'linear-gradient(135deg, #11253c, #1e4466)' }}
                  >
                    🔗 Copiar Link Rápido para outro PC
                  </button>
                  {deferredPrompt && (
                    <button
                      type="button"
                      onClick={handleInstallPwa}
                      className="df-input px-4 py-2 text-sm font-semibold"
                    >
                      📲 Instalar Aplicação no Ambiente de Trabalho
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => supabase.auth.signOut()}
                    className="px-4 py-2 rounded-xl text-sm font-semibold border"
                    style={{ borderColor: 'var(--red)', color: 'var(--red)' }}
                  >
                    Terminar sessão
                  </button>
                </div>
              </div>
            </div>
          ) : !selectedTripId ? (
            <div className="df-card p-10 text-center space-y-3">
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                Ainda não tens nenhuma viagem criada.
              </p>
              <button
                onClick={handleCreateTrip}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white"
                style={{ background: 'linear-gradient(135deg, #11253c, #1e4466)' }}
              >
                + Criar Primeira Viagem
              </button>
            </div>
          ) : activeTab === 'resumo' ? (
            <StageBuilder
              tripId={selectedTripId}
              tripTitle={trips.find((t) => t.id === selectedTripId)?.title || ''}
              summaryLevel={summaryLevel}
              riderProfile={riderProfile}
              idealRefuelKm={idealRefuelKm}
              totalBikeRangeKm={totalBikeRangeKm}
              onOpenGarage={() => setActiveTab('dados')}
              onDataChanged={() => loadTripStats(selectedTripId)}
            />
          ) : activeTab === 'cultural' ? (
            <CulturalStudio
              tripId={selectedTripId}
              tripTitle={selectedTrip?.title || ''}
              onDataChanged={() => loadTripStats(selectedTripId)}
            />
          ) : activeTab === 'orcamento' ? (
            <BudgetStudio
              tripId={selectedTripId}
              tripTitle={selectedTrip?.title || ''}
              riderProfile={riderProfile}
              onDataChanged={() => loadTripStats(selectedTripId)}
            />
          ) : activeTab === 'comitiva' ? (
            <TravelersAndAccessStudio
              tripId={selectedTripId}
              tripTitle={selectedTrip?.title}
              onDataChanged={() => loadTripStats(selectedTripId)}
            />
          ) : (
            <VaultAndStaysStudio
              tripId={selectedTripId}
              userId={session.user.id}
              onDataChanged={() => loadTripStats(selectedTripId)}
            />
          )}
        </main>
      </div>

      {toastMsg && (
        <div
          role="status"
          className="df2-toast fixed bottom-16 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 text-xs font-semibold"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
