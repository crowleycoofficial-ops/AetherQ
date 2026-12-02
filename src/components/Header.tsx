import React from 'react';
import {
  Atom,
  RefreshCw,
  Activity,
  Terminal,
  BookOpen,
  FileCode,
  Upload,
  FlaskConical,
  Database,
  Compass,
} from 'lucide-react';
import { DataProvenance, SignalRegime } from '../types';

interface HeaderProps {
  currentRegime: SignalRegime;
  onRegimeChange: (regime: SignalRegime) => void;
  provenance: DataProvenance;
  noiseLevel: number;
  onNoiseChange: (noise: number) => void;
  onRefresh: () => void;
  onOpenImportModal: () => void;
  activeView: 'dashboard' | 'library' | 'active_design' | 'codebase' | 'terminal' | 'docs';
  onViewChange: (view: 'dashboard' | 'library' | 'active_design' | 'codebase' | 'terminal' | 'docs') => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentRegime,
  onRegimeChange,
  provenance,
  noiseLevel,
  onNoiseChange,
  onRefresh,
  onOpenImportModal,
  activeView,
  onViewChange,
}) => {
  const isExternal = provenance === 'external_upload' || currentRegime === 'external_custom';

  return (
    <header className="bg-slate-950/95 border-b border-slate-800 backdrop-blur-md sticky top-0 z-50">
      {/* Top Banner */}
      <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        {/* Brand & Mission */}
        <div className="flex items-center space-x-3">
          <div className="relative flex items-center justify-center w-10 h-10 rounded-xl bg-cyan-950 border border-cyan-500/50 shadow-[0_0_15px_rgba(6,182,212,0.25)]">
            <Atom className="w-6 h-6 text-cyan-400 animate-spin-slow" />
            <div className="absolute inset-0 rounded-xl border border-cyan-400/20 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h1 className="text-lg font-bold tracking-tight text-white font-mono">
                AETHER<span className="text-cyan-400">-Q</span>
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider rounded bg-cyan-950/80 text-cyan-300 border border-cyan-800">
                v3.1 Aveugle
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Banc d'Analyse Non Linéaire, Topologie &amp; Systèmes Quantiques Ouverts
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
          <button
            onClick={() => onViewChange('dashboard')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              activeView === 'dashboard'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Console &amp; 3D</span>
          </button>
          <button
            onClick={() => onViewChange('library')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              activeView === 'library'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Bibliothèque</span>
          </button>
          <button
            onClick={() => onViewChange('active_design')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              activeView === 'active_design'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Design Actif</span>
          </button>
          <button
            onClick={() => onViewChange('codebase')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              activeView === 'codebase'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileCode className="w-3.5 h-3.5" />
            <span>Code Python 3.11+</span>
          </button>
          <button
            onClick={() => onViewChange('terminal')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              activeView === 'terminal'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Simulateur CLI</span>
          </button>
          <button
            onClick={() => onViewChange('docs')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              activeView === 'docs'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Architecture &amp; Specs</span>
          </button>
        </div>

        {/* Provenance Honnête & Import Externe */}
        <div className="flex items-center space-x-2 text-xs font-mono">
          <div
            className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg border ${
              isExternal
                ? 'bg-purple-950/60 border-purple-700 text-purple-300'
                : 'bg-amber-950/50 border-amber-800/80 text-amber-300'
            }`}
            title={
              isExternal
                ? 'Série temporelle externe analysée en aveugle'
                : 'Générateur synthétique local hors ligne (aucun QPU réel connecté)'
            }
          >
            <FlaskConical className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isExternal ? 'DONNÉES EXTERNES (Aveugle)' : 'SIMULATION SYNTHÉTIQUE (Hors Ligne)'}
            </span>
          </div>
          <button
            onClick={onOpenImportModal}
            className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-cyan-950/60 border border-cyan-700/70 text-cyan-300 hover:bg-cyan-900/60 transition"
            title="Importer un jeu de données CSV ou JSON pour tester l'analyseur en aveugle"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Importer (Aveugle)</span>
          </button>
          <button
            onClick={onRefresh}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-cyan-300 transition"
            title="Régénérer une réalisation synthétique"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Control Bar: Regimes & Parameters */}
      <div className="border-t border-slate-800/80 bg-slate-950/70 px-4 py-2">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
          {/* Regime Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400 font-mono text-[11px] uppercase tracking-wider">
              Source de Test :
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {[
                { id: 'pure_thermal_noise', label: 'Bruit Markov', badge: 'M0' },
                { id: 'non_markovian_colored', label: 'Bain Coloré AR(2)', badge: 'M1' },
                { id: 'hidden_chaotic_attractor', label: 'Rössler RK4', badge: 'M2' },
                { id: 'pulse_drift_resonance', label: 'Dérive Tore T2', badge: 'QP' },
              ].map((reg) => (
                <button
                  key={reg.id}
                  onClick={() => onRegimeChange(reg.id as SignalRegime)}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono transition flex items-center space-x-1.5 ${
                    currentRegime === reg.id
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 font-semibold'
                      : 'text-slate-400 hover:text-slate-200 bg-slate-900/60 border border-slate-800'
                  }`}
                >
                  <span>{reg.label}</span>
                  <span className="text-[10px] opacity-75 font-bold">[{reg.badge}]</span>
                </button>
              ))}
              {currentRegime === 'external_custom' && (
                <span className="px-2.5 py-1 rounded-md text-xs font-mono bg-purple-500/20 text-purple-200 border border-purple-500/40 font-semibold">
                  Série Externe Active
                </span>
              )}
            </div>
          </div>

          {/* Noise Slider */}
          <div className="flex items-center space-x-2 font-mono text-[11px] text-slate-400">
            <span>Bruit injecté &sigma; :</span>
            <input
              type="range"
              min="0.05"
              max="0.75"
              step="0.05"
              disabled={currentRegime === 'external_custom'}
              value={noiseLevel}
              onChange={(e) => onNoiseChange(parseFloat(e.target.value))}
              className="w-24 accent-cyan-500 cursor-pointer disabled:opacity-40"
            />
            <span className="text-cyan-300 font-semibold w-8">
              {(noiseLevel * 100).toFixed(0)}%
            </span>
          </div>
        </div>
      </div>
    </header>
  );
};
