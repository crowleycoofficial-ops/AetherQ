import React, { useState } from 'react';
import { DensityMatrixState } from '../types';
import { Layers, ShieldCheck, AlertTriangle, Sparkles } from 'lucide-react';

interface DensityMatrixViewProps {
  densityMatrix: DensityMatrixState;
}

export const DensityMatrixView: React.FC<DensityMatrixViewProps> = ({ densityMatrix }) => {
  const [component, setComponent] = useState<'real' | 'imag'>('real');
  const labels = ['|00⟩', '|01⟩', '|10⟩', '|11⟩'];

  const matrix = component === 'real' ? densityMatrix.real : densityMatrix.imag;

  const getCellColor = (val: number) => {
    if (component === 'imag') {
      if (Math.abs(val) < 0.01) return 'bg-slate-900 text-slate-500';
      return val > 0
        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
        : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30';
    }
    if (val > 0.3) return 'bg-cyan-500/25 text-cyan-200 border border-cyan-500/40 font-bold';
    if (val > 0.05) return 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/20';
    if (val < -0.05) return 'bg-rose-500/20 text-rose-300 border border-rose-500/30';
    return 'bg-slate-900 text-slate-500';
  };

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col h-full shadow-lg">
      <div className="flex items-center justify-between mb-3 border-b border-slate-800/80 pb-2">
        <div className="flex items-center space-x-2">
          <Layers className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-200">
            Tomographie Estimée : Matrice de Densité &rho; (4&times;4)
          </h3>
        </div>
        <div className="flex items-center space-x-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-xs">
          <button
            onClick={() => setComponent('real')}
            className={`px-2 py-0.5 rounded ${
              component === 'real' ? 'bg-emerald-600/30 text-emerald-300 font-medium' : 'text-slate-400'
            }`}
          >
            Re(&rho;)
          </button>
          <button
            onClick={() => setComponent('imag')}
            className={`px-2 py-0.5 rounded ${
              component === 'imag' ? 'bg-emerald-600/30 text-emerald-300 font-medium' : 'text-slate-400'
            }`}
          >
            Im(&rho;)
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col md:flex-row items-center gap-4">
        {/* 4x4 Grid Matrix */}
        <div className="w-full max-w-[280px] bg-slate-900/60 p-3 rounded-lg border border-slate-800 flex flex-col justify-center">
          <div className="grid grid-cols-5 gap-1 text-[11px] font-mono text-center mb-1">
            <span className="text-slate-600"></span>
            {labels.map((l) => (
              <span key={l} className="text-slate-400 font-semibold">{l}</span>
            ))}
          </div>
          {matrix.map((row, rIdx) => (
            <div key={rIdx} className="grid grid-cols-5 gap-1 text-[11px] font-mono items-center my-0.5">
              <span className="text-slate-400 font-semibold text-left">{labels[rIdx]}</span>
              {row.map((val, cIdx) => {
                const re = densityMatrix.real[rIdx][cIdx];
                const im = densityMatrix.imag[rIdx][cIdx];
                return (
                  <div
                    key={cIdx}
                    className={`h-9 flex items-center justify-center rounded text-xs transition ${getCellColor(val)}`}
                    title={`${labels[rIdx]}⟨${labels[cIdx]}| = ${re.toFixed(4)} ${im >= 0 ? '+' : '-'} ${Math.abs(im).toFixed(4)}i`}
                  >
                    {val.toFixed(2)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* Exact Spectral & Information Metrics */}
        <div className="flex-1 w-full space-y-2.5 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">Pureté Tr(&rho;&sup2;)</span>
              <span className="text-base font-mono font-bold text-emerald-300">
                {densityMatrix.purity.toFixed(4)}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">Entropie S(&rho;)</span>
              <span className="text-base font-mono font-bold text-cyan-300">
                {densityMatrix.vonNeumannEntropy.toFixed(4)}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">Concurrence C</span>
              <span className="text-base font-mono font-bold text-purple-300">
                {densityMatrix.concurrence.toFixed(4)}
              </span>
            </div>
          </div>

          {/* Exact Eigenvalues */}
          <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1">
            <span className="text-[11px] font-mono text-slate-400 block">
              Spectre exact de &rho; (&Sigma;&lambda;<sub>i</sub> = {densityMatrix.trace.toFixed(4)}) :
            </span>
            <div className="grid grid-cols-4 gap-1.5 font-mono text-[11px]">
              {densityMatrix.eigenvalues.map((ev, idx) => (
                <div key={idx} className="px-1.5 py-1 rounded bg-slate-950 border border-slate-800 text-center">
                  <span className="text-slate-500 text-[9px] block">&lambda;{idx}</span>
                  <span className="text-cyan-300 font-semibold">{ev.toFixed(4)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1">
            <div className="flex items-center space-x-1.5 text-slate-300 font-medium">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              <span>Cohérences &amp; Précaution Physique :</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {densityMatrix.concurrence > 0.3
                ? 'Termes croisés résiduels non nuls. La concurrence de Wootters mesure l’intrication algébrique de ρ, mais ne constitue pas à elle seule une violation expérimentale des inégalités de Bell.'
                : 'État statistique dominé par la diagonale (faible cohérence hors-diagonale), conforme à un régime thermique ou faiblement corrélé.'}
            </p>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 bg-slate-900/50 p-2 rounded border border-slate-800/80">
            <span>Tr(&rho;) = <strong>{densityMatrix.trace.toFixed(4)}</strong></span>
            <span className={`flex items-center space-x-1 ${densityMatrix.isPhysicalState ? 'text-emerald-400' : 'text-rose-400'}`}>
              {densityMatrix.isPhysicalState ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              <span>&lambda;<sub>min</sub>={densityMatrix.minEigenvalue.toFixed(4)} ({densityMatrix.isPhysicalState ? 'PSD Valide' : 'Invalide'})</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
