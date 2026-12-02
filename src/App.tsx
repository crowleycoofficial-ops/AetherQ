import React, { useState, useMemo, useEffect } from 'react';
import {
  BlindSessionState,
  DataLibraryEntry,
  NormalizedDataset,
  SignalRegime,
  WinningModelId,
} from './types';
import {
  generateSyntheticQPURawData,
  analyzeNormalizedDataset,
} from './utils/quantumMath';
import { PUBLIC_DATASETS_CATALOG } from './data/publicDatasetsCatalog';
import {
  buildNormalizedDataset,
  computeSha256Hex,
  inspectBytesByFormat,
} from './adapters';
import { Header } from './components/Header';
import { PhaseSpaceCanvas3D } from './components/PhaseSpaceCanvas3D';
import { TDAPersistenceView } from './components/TDAPersistenceView';
import { IQPlaneView } from './components/IQPlaneView';
import { DensityMatrixView } from './components/DensityMatrixView';
import { CodebaseExplorer } from './components/CodebaseExplorer';
import { PipelineTerminal } from './components/PipelineTerminal';
import { ArchitectureDocs } from './components/ArchitectureDocs';
import { TransceiverCognitivePanel } from './components/TransceiverCognitivePanel';
import { KoopmanSpectralView } from './components/KoopmanSpectralView';
import { ModelComparisonView } from './components/ModelComparisonView';
import { DataLibraryPanel } from './components/DataLibraryPanel';
import { ActiveExperimentPanel } from './components/ActiveExperimentPanel';
import {
  BlindImportModal,
  PreloadedImportPayload,
} from './components/BlindImportModal';
import {
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Eye,
  EyeOff,
  Lock,
} from 'lucide-react';

const LOCAL_LIBRARY_STORAGE_KEY = 'aetherq_local_library_v1';

const MODEL_SHORT_LABELS: Record<WinningModelId, { text: string; color: string }> = {
  M0_MARKOVIAN: { text: 'M0 : MARKOVIEN', color: 'text-emerald-400' },
  M1_NON_MARKOVIAN_LINEAR: { text: 'M1 : BAIN LINÉAIRE', color: 'text-amber-300' },
  M2_DETERMINISTIC_NONLINEAR: { text: 'M2 : NON-LINÉAIRE', color: 'text-rose-400' },
};

function loadSavedLocalEntries(): DataLibraryEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [currentRegime, setCurrentRegime] = useState<SignalRegime>('hidden_chaotic_attractor');
  const [noiseLevel, setNoiseLevel] = useState<number>(0.15);
  const [seedCounter, setSeedCounter] = useState<number>(0);
  const [activeView, setActiveView] = useState<
    'dashboard' | 'library' | 'active_design' | 'codebase' | 'terminal' | 'docs'
  >('dashboard');

  // Bibliothèque locale + catalogue public vérifié
  const [localEntries, setLocalEntries] = useState<DataLibraryEntry[]>(loadSavedLocalEntries);
  const [isLoadingAsset, setIsLoadingAsset] = useState<string | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  // Import multi-format & mode aveugle
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [preloadedImport, setPreloadedImport] = useState<PreloadedImportPayload | null>(null);
  const [activeDataset, setActiveDataset] = useState<NormalizedDataset | null>(null);
  const [blindSession, setBlindSession] = useState<BlindSessionState | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      // Sauvegarder en plafonnant les lignes stockées pour respecter le quota localStorage
      const compact = localEntries.map((entry) => {
        if (!entry.cachedNormalizedDataset) return entry;
        return {
          ...entry,
          cachedNormalizedDataset: {
            ...entry.cachedNormalizedDataset,
            rows: entry.cachedNormalizedDataset.rows.slice(0, 1500),
          },
        };
      });
      window.localStorage.setItem(LOCAL_LIBRARY_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignorer si quota localStorage dépassé
    }
  }, [localEntries]);

  const allLibraryEntries = useMemo<DataLibraryEntry[]>(() => {
    const localIds = new Set(localEntries.map((e) => e.dataset_id));
    const merged = [
      ...localEntries,
      ...PUBLIC_DATASETS_CATALOG.filter((e) => !localIds.has(e.dataset_id)),
    ];
    return merged;
  }, [localEntries]);

  const isBlindMasked = Boolean(blindSession?.enabled && !blindSession.revealed);

  const simulation = useMemo(() => {
    if (currentRegime === 'external_custom' && activeDataset && activeDataset.rows.length >= 40) {
      return analyzeNormalizedDataset(
        activeDataset,
        isBlindMasked ? blindSession?.maskedTitle : undefined
      );
    }
    return generateSyntheticQPURawData(currentRegime, 720, noiseLevel, seedCounter);
  }, [currentRegime, noiseLevel, seedCounter, activeDataset, isBlindMasked, blindSession]);

  const handleRefresh = () => {
    setSeedCounter((prev) => prev + 1);
  };

  const activateNormalizedDataset = (dataset: NormalizedDataset, saveToLib: boolean) => {
    setActiveDataset(dataset);
    setCurrentRegime('external_custom');
    setActiveView('dashboard');

    if (dataset.manifest.blind_test) {
      const token = `AQ-${dataset.manifest.file_sha256.slice(0, 8).toUpperCase()}`;
      setBlindSession({
        enabled: true,
        sealed: false,
        revealed: false,
        blindTokenId: token,
        maskedTitle: `Flux Aveugle [${token}] (${dataset.rows.length} pts)`,
        sealedAtUtc: null,
      });
    } else {
      setBlindSession(null);
    }

    if (saveToLib) {
      const newEntry: DataLibraryEntry = {
        dataset_id: dataset.manifest.dataset_id,
        title: dataset.manifest.title,
        source_name: dataset.manifest.source_name,
        source_url: dataset.manifest.source_url,
        doi: dataset.manifest.doi,
        citation: dataset.manifest.citation,
        license: dataset.manifest.license,
        published_date: dataset.manifest.retrieved_at_utc.slice(0, 10),
        format: dataset.manifest.file_name.toLowerCase().endsWith('.mat')
          ? 'MAT'
          : dataset.manifest.file_name.toLowerCase().endsWith('.h5') ||
            dataset.manifest.file_name.toLowerCase().endsWith('.hdf5')
          ? 'HDF5'
          : dataset.manifest.file_name.toLowerCase().endsWith('.xlsx') ||
            dataset.manifest.file_name.toLowerCase().endsWith('.xls')
          ? 'XLSX'
          : dataset.manifest.file_name.toLowerCase().endsWith('.npy')
          ? 'NPY'
          : dataset.manifest.file_name.toLowerCase().endsWith('.npz')
          ? 'NPZ'
          : dataset.manifest.file_name.toLowerCase().endsWith('.json')
          ? 'JSON'
          : dataset.manifest.file_name.toLowerCase().endsWith('.txt')
          ? 'TXT'
          : 'CSV',
        file_name: dataset.manifest.file_name,
        file_size_bytes: null,
        file_sha256: dataset.manifest.file_sha256,
        provenance_class: dataset.manifest.provenance_class,
        signal_kind: dataset.manifest.signal_kind,
        device_platform: dataset.manifest.device_platform,
        qubit_type: dataset.manifest.qubit_type,
        measurement_level: dataset.manifest.measurement_level,
        time_unit: dataset.manifest.time_unit,
        amplitude_unit: dataset.manifest.amplitude_unit,
        sampling_rate_hz: dataset.manifest.sampling_rate_hz,
        limitations: dataset.manifest.notes.length
          ? dataset.manifest.notes
          : ['Jeu importé localement par l’utilisateur.'],
        recommended_use: ['Analyse non linéaire et validation aetherq.dataset.v1.'],
        isLocalCopy: true,
        isVerifiedRemoteFetch: false,
        availabilityNote: `Copie locale normalisée (${dataset.rows.length} lignes).`,
        cachedNormalizedDataset: dataset,
      };

      setLocalEntries((prev) => [
        newEntry,
        ...prev.filter((e) => e.dataset_id !== newEntry.dataset_id),
      ]);
    }
  };

  const handleInspectLibraryEntry = async (
    entry: DataLibraryEntry,
    launchBlindDirect: boolean = false
  ) => {
    setLibraryError(null);

    if (entry.cachedNormalizedDataset) {
      if (launchBlindDirect) {
        const ds: NormalizedDataset = {
          ...entry.cachedNormalizedDataset,
          manifest: { ...entry.cachedNormalizedDataset.manifest, blind_test: true },
        };
        activateNormalizedDataset(ds, false);
        return;
      }
      activateNormalizedDataset(
        {
          ...entry.cachedNormalizedDataset,
          manifest: { ...entry.cachedNormalizedDataset.manifest, blind_test: false },
        },
        false
      );
      return;
    }

    if (!entry.localAssetUrl) {
      setPreloadedImport(null);
      setIsImportModalOpen(true);
      return;
    }

    try {
      setIsLoadingAsset(entry.dataset_id);
      const resp = await fetch(entry.localAssetUrl);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} lors de la lecture de ${entry.localAssetUrl}`);
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const sha = await computeSha256Hex(bytes);

      if (launchBlindDirect && entry.defaultChannelMapping) {
        const preview = await inspectBytesByFormat(bytes, entry.file_name, sha, entry.format, {
          selectedContainerItem: entry.defaultContainerItem,
        });
        if (preview.error) {
          throw new Error(preview.error);
        }
        const normalized = buildNormalizedDataset({
          preview,
          mapping: entry.defaultChannelMapping,
          datasetId: entry.dataset_id,
          title: entry.title,
          sourceName: entry.source_name,
          sourceUrl: entry.source_url,
          doi: entry.doi,
          citation: entry.citation,
          license: entry.license,
          provenanceClass: entry.provenance_class,
          signalKind: entry.signal_kind,
          devicePlatform: entry.device_platform,
          qubitType: entry.qubit_type,
          measurementLevel: entry.measurement_level,
          samplingRateHz: entry.sampling_rate_hz,
          timeUnit: entry.time_unit,
          amplitudeUnit: entry.amplitude_unit,
          blindTest: true,
          notes: entry.limitations,
        });
        if (normalized.qualityReport.overallStatus === 'FAIL') {
          throw new Error(normalized.qualityReport.blockingReasons.join(' | '));
        }
        activateNormalizedDataset(normalized, false);
        setIsLoadingAsset(null);
        return;
      }

      setPreloadedImport({
        fileName: entry.file_name,
        bytes,
        sha256: sha,
        title: entry.title,
        sourceName: entry.source_name,
        sourceUrl: entry.source_url,
        doi: entry.doi,
        citation: entry.citation,
        license: entry.license,
        provenanceClass: entry.provenance_class,
        signalKind: entry.signal_kind,
        devicePlatform: entry.device_platform,
        qubitType: entry.qubit_type,
        timeUnit: entry.time_unit,
        amplitudeUnit: entry.amplitude_unit,
        samplingRateHz: entry.sampling_rate_hz,
        defaultContainerItem: entry.defaultContainerItem,
        defaultChannelMapping: entry.defaultChannelMapping,
        defaultBlindTest: launchBlindDirect,
        notes: entry.limitations,
      });
      setIsImportModalOpen(true);
    } catch (err) {
      setLibraryError(
        `Impossible de charger "${entry.title}" : ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsLoadingAsset(null);
    }
  };

  const handleDeleteLocalEntry = (datasetId: string) => {
    setLocalEntries((prev) => prev.filter((e) => e.dataset_id !== datasetId));
  };

  const handleSealAndRevealBlindReport = () => {
    setBlindSession((prev) =>
      prev
        ? {
            ...prev,
            sealed: true,
            revealed: true,
            sealedAtUtc: new Date().toISOString(),
          }
        : null
    );
  };

  const isInstability = simulation.chaosMetrics.isExponentialInstability;
  const winningModel = simulation.modelComparison.winningModel;
  const verdictMeta = MODEL_SHORT_LABELS[winningModel];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30 selection:text-cyan-200">
      <Header
        currentRegime={currentRegime}
        onRegimeChange={(reg) => {
          setCurrentRegime(reg);
          if (reg !== 'external_custom') {
            setActiveView('dashboard');
          }
        }}
        provenance={simulation.provenance}
        noiseLevel={noiseLevel}
        onNoiseChange={setNoiseLevel}
        onRefresh={handleRefresh}
        onOpenImportModal={() => {
          setPreloadedImport(null);
          setIsImportModalOpen(true);
        }}
        activeView={activeView}
        onViewChange={setActiveView}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 space-y-6">
        {activeView === 'dashboard' && (
          <div className="space-y-6">
            {/* Bannière Provenance & Scellement du Mode Aveugle */}
            {currentRegime === 'external_custom' && activeDataset && (
              <div
                data-testid="blind-provenance-banner"
                className={`p-4 rounded-xl border shadow-lg flex flex-wrap items-center justify-between gap-4 ${
                  isBlindMasked
                    ? 'bg-purple-950/40 border-purple-700/80'
                    : 'bg-slate-900/80 border-cyan-700/60'
                }`}
              >
                {isBlindMasked ? (
                  <>
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2 text-xs font-mono font-bold text-purple-200">
                        <EyeOff className="w-4 h-4 text-purple-400" />
                        <span>MODE AVEUGLE ACTIF — {blindSession?.maskedTitle}</span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-300">
                        Provenance, source, signal_kind et labels d’état sont masqués au moteur d’analyse et à l’affichage jusqu’au scellement du rapport.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSealAndRevealBlindReport}
                      className="flex items-center space-x-2 px-3.5 py-2 rounded-lg bg-purple-500 hover:bg-purple-400 text-slate-950 text-xs font-mono font-bold transition shadow"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Sceller &amp; Révéler le Rapport</span>
                    </button>
                  </>
                ) : (
                  <div className="w-full space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <Eye className="w-4 h-4 text-cyan-400" />
                        <span className="font-bold text-slate-100">
                          {activeDataset.manifest.title}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-700 text-emerald-300 text-[10px]">
                          provenance={activeDataset.manifest.provenance_class}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-cyan-950/70 border border-cyan-700 text-cyan-300 text-[10px]">
                          {activeDataset.manifest.signal_kind}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400">
                        SHA-256 : {activeDataset.manifest.file_sha256.slice(0, 16)}...
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                      <span>
                        Source : {activeDataset.manifest.source_name} • Licence :{' '}
                        {activeDataset.manifest.license || 'non spécifiée'} •{' '}
                        {activeDataset.rows.length} échantillons valides
                      </span>
                      {blindSession?.sealedAtUtc && (
                        <span className="text-purple-300">
                          Scellé à {blindSession.sealedAtUtc} (aveugle relatif aux labels masqués avant scellement)
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Real-time Blind KPI Ribbon */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {/* Lyapunov + Surrogate Z-score */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 shadow">
                <span className="text-[11px] font-mono text-slate-400 block mb-1">
                  Exposant &lambda;<sub>max</sub>
                </span>
                <span
                  className={`text-lg font-mono font-bold block ${
                    isInstability ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {simulation.chaosMetrics.largestLyapunovExponent >= 0
                    ? `+${simulation.chaosMetrics.largestLyapunovExponent.toFixed(4)}`
                    : simulation.chaosMetrics.largestLyapunovExponent.toFixed(4)}
                </span>
                <span className="text-[10px] text-slate-400 font-mono">
                  Surrogate Z = {simulation.chaosMetrics.surrogateTest.zScore.toFixed(2)}
                </span>
              </div>

              {/* Correlation Dimension D2 */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 shadow">
                <span className="text-[11px] font-mono text-slate-400 block mb-1">
                  Dimension D<sub>2</sub>
                </span>
                <span className="text-lg font-mono font-bold text-cyan-300 block">
                  {simulation.chaosMetrics.correlationDimensionD2.toFixed(2)}
                </span>
                <span className="text-[10px] text-slate-400 font-mono block">
                  Takens m &ge; {simulation.takensParams.recommendedMinM}
                </span>
              </div>

              {/* Takens Delay & Embedding */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 shadow">
                <span className="text-[11px] font-mono text-slate-400 block mb-1">
                  Plongement (&tau; / m)
                </span>
                <span className="text-lg font-mono font-bold text-purple-300 block">
                  &tau;={simulation.takensParams.timeDelayTau} | m={simulation.takensParams.embeddingDimensionM}
                </span>
                <span
                  className={`text-[10px] font-mono block ${
                    simulation.takensParams.takensConditionSatisfied ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {simulation.takensParams.takensConditionSatisfied ? 'm > 2D2 satisfait' : 'Projection m < 2D2+1'}
                </span>
              </div>

              {/* Koopman Spectral Radius */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 shadow">
                <span className="text-[11px] font-mono text-slate-400 block mb-1">
                  Koopman |K|<sub>max</sub>
                </span>
                <span className="text-lg font-mono font-bold text-cyan-300 block">
                  {simulation.koopmanMetrics.maxEigenvalueMagnitude.toFixed(3)}
                </span>
                <span className="text-[10px] text-slate-400 font-mono block">
                  EDMD 8 observ. centrées
                </span>
              </div>

              {/* Temporal Memory Index */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 shadow">
                <span className="text-[11px] font-mono text-slate-400 block mb-1">
                  Mémoire Temp. (ACF)
                </span>
                <span
                  className={`text-lg font-mono font-bold block ${
                    simulation.koopmanMetrics.isNonMarkovianMemory ? 'text-amber-300' : 'text-emerald-400'
                  }`}
                >
                  {simulation.koopmanMetrics.temporalMemoryIndex.toFixed(3)}
                </span>
                <span className="text-[10px] text-slate-400 font-mono block">
                  ACF(1) = {simulation.koopmanMetrics.lag1Autocorrelation.toFixed(2)}
                </span>
              </div>

              {/* Model Selection Verdict */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 shadow">
                <span className="text-[11px] font-mono text-slate-400 block mb-1">
                  Modèle Retenu
                </span>
                <div className="flex items-center space-x-1">
                  {winningModel === 'M2_DETERMINISTIC_NONLINEAR' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : winningModel === 'M1_NON_MARKOVIAN_LINEAR' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  <span className={`text-xs font-mono font-bold ${verdictMeta.color}`}>
                    {verdictMeta.text}
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 font-mono block mt-1 truncate">
                  Tr(&rho;&sup2;) = {simulation.densityMatrix.purity.toFixed(4)}
                </span>
              </div>
            </div>

            {/* 3D Phase Space Canvas (Hero Component) */}
            <div className="w-full h-[440px]">
              <PhaseSpaceCanvas3D
                trajectory={simulation.embeddedTrajectory}
                tau={simulation.takensParams.timeDelayTau}
                isChaotic={isInstability}
                lambdaMax={simulation.chaosMetrics.largestLyapunovExponent}
                winningModel={winningModel}
                recommendedMinM={simulation.takensParams.recommendedMinM}
              />
            </div>

            {/* Competing Models M0/M1/M2 & Surrogate / D2(m) Validation */}
            <ModelComparisonView
              modelComparison={simulation.modelComparison}
              chaosMetrics={simulation.chaosMetrics}
              takensParams={simulation.takensParams}
            />

            {/* 2x2 Symmetric Diagnostic Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="min-h-[380px]">
                <TDAPersistenceView
                  tdaMetrics={simulation.tdaMetrics}
                  h0Points={simulation.persistencePointsH0}
                  h1Points={simulation.persistencePointsH1}
                />
              </div>

              <div className="min-h-[380px]">
                <KoopmanSpectralView koopmanMetrics={simulation.koopmanMetrics} />
              </div>

              <div className="min-h-[380px]">
                <IQPlaneView
                  iqCloud={simulation.iqCloud}
                  rawWaveform={simulation.rawTimeSeries}
                  provenance={simulation.provenance}
                  hasExplicitIQ={simulation.hasExplicitIQ}
                  signalKindLabel={
                    isBlindMasked
                      ? 'masqué (mode aveugle)'
                      : simulation.datasetManifest?.signal_kind
                  }
                />
              </div>

              <div className="min-h-[380px]">
                <DensityMatrixView densityMatrix={simulation.densityMatrix} />
              </div>
            </div>

            {/* DRAG Prototype & Epistemically Calibrated Synthesis */}
            <TransceiverCognitivePanel
              chaosMetrics={simulation.chaosMetrics}
              tdaMetrics={simulation.tdaMetrics}
              modelComparison={simulation.modelComparison}
              takensParams={simulation.takensParams}
            />
          </div>
        )}

        {activeView === 'library' && (
          <DataLibraryPanel
            entries={allLibraryEntries}
            activeDatasetId={activeDataset?.manifest.dataset_id ?? null}
            isLoadingAsset={isLoadingAsset}
            loadError={libraryError}
            onInspectEntry={(entry, launchBlind) => void handleInspectLibraryEntry(entry, launchBlind)}
            onDeleteLocalEntry={handleDeleteLocalEntry}
            onOpenImportModal={() => {
              setPreloadedImport(null);
              setIsImportModalOpen(true);
            }}
          />
        )}

        {activeView === 'active_design' && (
          <ActiveExperimentPanel
            simulation={simulation}
            activeDataset={activeDataset}
            isBlindMasked={isBlindMasked}
            maskedTitle={blindSession?.maskedTitle}
            onApplySimulatorParameters={(regime, nextNoise) => {
              setCurrentRegime(regime);
              setNoiseLevel(nextNoise);
              setSeedCounter((prev) => prev + 1);
            }}
            onOpenLibrary={() => setActiveView('library')}
          />
        )}

        {activeView === 'codebase' && <CodebaseExplorer />}

        {activeView === 'terminal' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-xs text-slate-300">
              <span className="font-semibold text-cyan-300">Journal du Pipeline Aveugle :</span>{' '}
              Affiche les métriques réellement calculées sur le flux actif ({simulation.regimeLabel}) et reflète
              l'architecture Python de référence (<code className="text-cyan-400 font-mono">scripts/run_offline_pipeline.py</code>).
            </div>
            <PipelineTerminal simulation={simulation} />
          </div>
        )}

        {activeView === 'docs' && <ArchitectureDocs />}
      </main>

      <footer className="border-t border-slate-900 bg-slate-950/80 px-4 py-3 text-center text-xs text-slate-500 font-mono">
        AETHER-Q • Banc d'Analyse Aveugle (aetherq.dataset.v1, Takens, Surrogates FFT, Homologie Z2, EDMD Koopman, Matrice 4x4 Exacte)
      </footer>

      <BlindImportModal
        isOpen={isImportModalOpen}
        preloadedPayload={preloadedImport}
        onClose={() => {
          setIsImportModalOpen(false);
          setPreloadedImport(null);
        }}
        onCompleteAnalysis={(dataset, saveToLib) => {
          setIsImportModalOpen(false);
          setPreloadedImport(null);
          activateNormalizedDataset(dataset, saveToLib);
        }}
      />
    </div>
  );
}
