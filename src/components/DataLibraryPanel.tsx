import React, { useMemo, useState } from 'react';
import {
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FlaskConical,
  HardDriveDownload,
  ShieldCheck,
  Trash2,
  Upload,
  AlertTriangle,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { DataLibraryEntry, ProvenanceClass, SignalKind } from '../types';

interface DataLibraryPanelProps {
  entries: DataLibraryEntry[];
  activeDatasetId: string | null;
  isLoadingAsset: string | null;
  loadError: string | null;
  onInspectEntry: (entry: DataLibraryEntry, launchBlindDirect?: boolean) => void;
  onDeleteLocalEntry: (datasetId: string) => void;
  onOpenImportModal: () => void;
}

const PROVENANCE_BADGES: Record<ProvenanceClass, { label: string; cls: string }> = {
  experimental: {
    label: 'Expérimental',
    cls: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/70',
  },
  simulation: {
    label: 'Simulation',
    cls: 'bg-amber-950/70 text-amber-300 border-amber-700/70',
  },
  derived: {
    label: 'Dérivé / Figure',
    cls: 'bg-sky-950/70 text-sky-300 border-sky-700/70',
  },
  unknown: {
    label: 'Non qualifié / Référence',
    cls: 'bg-slate-800/80 text-slate-300 border-slate-700',
  },
};

const SIGNAL_KIND_LABELS: Record<SignalKind, string> = {
  raw_iq_waveform: 'raw_iq_waveform',
  integrated_iq: 'integrated_iq',
  averaged_iq_sweep: 'averaged_iq_sweep',
  shot_counts: 'shot_counts',
  bitstrings: 'bitstrings',
  state_probabilities: 'state_probabilities',
  pulse_envelope: 'pulse_envelope',
  derived_series: 'derived_series',
  unknown: 'unknown',
};

function formatByteSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return 'Taille variable / distante';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export const DataLibraryPanel: React.FC<DataLibraryPanelProps> = ({
  entries,
  activeDatasetId,
  isLoadingAsset,
  loadError,
  onInspectEntry,
  onDeleteLocalEntry,
  onOpenImportModal,
}) => {
  const [provenanceFilter, setProvenanceFilter] = useState<'all' | ProvenanceClass>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (provenanceFilter !== 'all' && entry.provenance_class !== provenanceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.source_name.toLowerCase().includes(q) ||
        entry.dataset_id.toLowerCase().includes(q) ||
        entry.format.toLowerCase().includes(q) ||
        entry.signal_kind.toLowerCase().includes(q)
      );
    });
  }, [entries, provenanceFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Database className="w-5 h-5 text-cyan-400" />
              <h2 className="text-lg font-bold text-slate-100 font-mono">
                Bibliothèque de Données &amp; Provenance (aetherq.dataset.v1)
              </h2>
            </div>
            <p className="text-xs text-slate-400 max-w-3xl leading-relaxed">
              Séparation stricte entre mesures expérimentales, simulations, séries dérivées et dépôts de référence.
              Les données IBM Quantum actuelles sont bornées à <code className="text-cyan-300">counts_or_bitstrings</code>{' '}
              (retrait de <code className="text-cyan-300">qiskit.pulse</code> dans Qiskit 2.0).
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenImportModal}
            className="flex items-center space-x-2 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-mono text-xs font-bold transition shadow"
          >
            <Upload className="w-4 h-4" />
            <span>Importer un Fichier Local</span>
          </button>
        </div>

        {/* Filters & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
            {(
              [
                { id: 'all', label: `Tous (${entries.length})` },
                { id: 'experimental', label: 'Expérimental' },
                { id: 'simulation', label: 'Simulation' },
                { id: 'derived', label: 'Dérivé / Figure' },
                { id: 'unknown', label: 'Référence / Non qualifié' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setProvenanceFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md border transition ${
                  provenanceFilter === tab.id
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40 font-semibold'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer (Zenodo, NIST, MAT, IQ...)"
              aria-label="Filtrer la bibliothèque de données"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        {loadError && (
          <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-700 text-rose-200 text-xs font-mono flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{loadError}</span>
          </div>
        )}
      </div>

      {/* Dataset Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredEntries.map((entry) => {
          const provBadge = PROVENANCE_BADGES[entry.provenance_class];
          const isActive = activeDatasetId === entry.dataset_id;
          const isLoading = isLoadingAsset === entry.dataset_id;
          const isExpanded = expandedId === entry.dataset_id;
          const canLoadDirectly = Boolean(entry.localAssetUrl || entry.cachedNormalizedDataset);

          return (
            <article
              key={entry.dataset_id}
              data-testid={`library-entry-${entry.dataset_id}`}
              className={`bg-slate-950 border rounded-xl p-4 shadow-lg flex flex-col justify-between space-y-4 transition ${
                isActive ? 'border-cyan-500/70 ring-1 ring-cyan-500/30' : 'border-slate-800'
              }`}
            >
              <div className="space-y-3">
                {/* Top Badges */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded border ${provBadge.cls}`}>
                      {provBadge.label}
                    </span>
                    <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-900 text-cyan-300 border border-slate-700">
                      {SIGNAL_KIND_LABELS[entry.signal_kind]}
                    </span>
                    <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-900 text-slate-300 border border-slate-800">
                      {entry.format}
                    </span>
                    {entry.isVerifiedRemoteFetch && (
                      <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-emerald-950/60 text-emerald-300 border border-emerald-800 flex items-center space-x-1">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Vérifié localement</span>
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-slate-500">
                    {entry.published_date}
                  </span>
                </div>

                {/* Title & Source */}
                <div>
                  <h3 className="text-sm font-bold text-slate-100 leading-snug">
                    {entry.title}
                  </h3>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">
                    {entry.source_name} • {entry.file_name} ({formatByteSize(entry.file_size_bytes)})
                  </p>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono bg-slate-900/60 p-2.5 rounded-lg border border-slate-800/80">
                  <div>
                    <span className="text-slate-500 block">Licence</span>
                    <span className="text-slate-200 truncate block" title={entry.license || 'Inconnue'}>
                      {entry.license || 'Non spécifiée'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Plateforme / Qubit</span>
                    <span className="text-slate-200 truncate block" title={entry.device_platform || 'Non documentée'}>
                      {entry.qubit_type || entry.device_platform || 'Non documenté'}
                    </span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500 block">SHA-256</span>
                    <span className="text-slate-300 break-all">
                      {entry.file_sha256 ? entry.file_sha256 : 'Non calculé (fichier distant non téléchargé)'}
                    </span>
                  </div>
                </div>

                {/* Availability & Limitations */}
                <div className="text-[11px] text-slate-300 bg-slate-900/40 p-2.5 rounded-lg border border-slate-800/70 space-y-1.5">
                  <div className="flex items-center space-x-1.5 font-mono text-amber-300">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{entry.availabilityNote}</span>
                  </div>
                  {entry.limitations.slice(0, isExpanded ? entry.limitations.length : 1).map((lim, idx) => (
                    <p key={idx} className="text-slate-400 leading-relaxed">
                      • {lim}
                    </p>
                  ))}
                  {isExpanded && entry.citation && (
                    <p className="text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800">
                      Citation : {entry.citation}
                    </p>
                  )}
                  {(entry.limitations.length > 1 || entry.citation) && (
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : entry.dataset_id)}
                      className="text-[10px] font-mono text-cyan-400 hover:underline"
                    >
                      {isExpanded ? 'Réduire les détails' : `Voir toutes les limites & citation (${entry.limitations.length})`}
                    </button>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  {canLoadDirectly ? (
                    <>
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => onInspectEntry(entry, false)}
                        className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-mono transition disabled:opacity-50"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-cyan-400" />
                        <span>{isLoading ? 'Chargement...' : 'Prévisualiser & Mapper'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => onInspectEntry(entry, true)}
                        className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-purple-950/70 hover:bg-purple-900/70 text-purple-200 border border-purple-700/80 text-xs font-mono transition disabled:opacity-50"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>Test Aveugle</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={onOpenImportModal}
                      className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono transition"
                    >
                      <HardDriveDownload className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Importer fichier téléchargé</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center space-x-2">
                  {entry.source_url && entry.source_url.startsWith('http') && (
                    <a
                      href={entry.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 text-[11px] font-mono transition"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Dépôt</span>
                    </a>
                  )}
                  {entry.isLocalCopy && !entry.localAssetUrl && (
                    <button
                      type="button"
                      onClick={() => onDeleteLocalEntry(entry.dataset_id)}
                      aria-label={`Supprimer copie locale ${entry.title}`}
                      className="p-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 text-rose-300 border border-rose-800/70 transition"
                      title="Supprimer la copie locale de la bibliothèque"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {filteredEntries.length === 0 && (
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-8 text-center text-xs font-mono text-slate-400">
          <FlaskConical className="w-6 h-6 text-slate-600 mx-auto mb-2" />
          Aucun jeu de données ne correspond à vos filtres actuels.
        </div>
      )}
    </div>
  );
};
