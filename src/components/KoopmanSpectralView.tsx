import React, { useState } from 'react';
import { KoopmanMetrics } from '../types';
import { Network, ShieldAlert, CheckCircle2 } from 'lucide-react';

interface KoopmanSpectralViewProps {
  koopmanMetrics: KoopmanMetrics;
}

export const KoopmanSpectralView: React.FC<KoopmanSpectralViewProps> = ({ koopmanMetrics }) => {
  const [activeTab, setActiveTab] = useState<'complex_plane' | 'modes'>('complex_plane');

  const width = 260;
  const height = 260;
  const cx = width / 2;
  const cy = height / 2;
  const radius = 92;

  const toSvgX = (re: number) => cx + re * radius;
  const toSvgY = (im: number) => cy - im * radius;

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col h-full shadow-lg">
      <div className="flex items-center justify-between mb-3 border-b border-slate-800/80 pb-2">
        <div className="flex items-center space-x-2">
          <Network className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-200">
            Opérateur de Koopman (EDMD Réel) &amp; Mémoire Temporelle
          </h3>
        </div>
        <div className="flex items-center space-x-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-xs">
          <button
            onClick={() => setActiveTab('complex_plane')}
            className={`px-2 py-0.5 rounded ${
              activeTab === 'complex_plane' ? 'bg-cyan-600/30 text-cyan-300 font-medium' : 'text-slate-400'
            }`}
          >
            Plan Complexe
          </button>
          <button
            onClick={() => setActiveTab('modes')}
            className={`px-2 py-0.5 rounded ${
              activeTab === 'modes' ? 'bg-cyan-600/30 text-cyan-300 font-medium' : 'text-slate-400'
            }`}
          >
            Modes Propres
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col md:flex-row items-center gap-4">
        <div className="relative w-full max-w-[270px] aspect-square bg-slate-900/60 rounded-lg border border-slate-800 p-2 flex items-center justify-center overflow-hidden">
          {activeTab === 'complex_plane' ? (
            <svg width={width} height={height} className="overflow-visible">
              <line x1={0} y1={cy} x2={width} y2={cy} stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
              <line x1={cx} y1={0} x2={cx} y2={height} stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
              <circle
                cx={cx}
                cy={cy}
                r={radius}
                fill="rgba(6, 182, 212, 0.03)"
                stroke="#06b6d4"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
              <circle
                cx={cx}
                cy={cy}
                r={radius * 0.7}
                fill="rgba(148, 163, 184, 0.04)"
                stroke="#475569"
                strokeWidth="0.75"
                strokeDasharray="2 2"
              />

              {koopmanMetrics.eigenvalues.map((ev, idx) => {
                const px = toSvgX(ev.real);
                const py = toSvgY(ev.imag);
                const isNearUnitCircle = ev.magnitude >= 0.90;

                return (
                  <g key={idx}>
                    <circle
                      cx={px}
                      cy={py}
                      r={isNearUnitCircle ? '4.5' : '3.2'}
                      fill={isNearUnitCircle ? '#f43f5e' : '#38bdf8'}
                      stroke={isNearUnitCircle ? '#ffe4e6' : 'none'}
                      strokeWidth={isNearUnitCircle ? '1.5' : '0'}
                      opacity={0.88}
                    />
                    {isNearUnitCircle && (
                      <line
                        x1={cx}
                        y1={cy}
                        x2={px}
                        y2={py}
                        stroke="#f43f5e"
                        strokeWidth="0.8"
                        strokeDasharray="2 2"
                        opacity="0.4"
                      />
                    )}
                  </g>
                );
              })}

              <text x={width - 34} y={cy - 6} fill="#64748b" fontSize="10" fontFamily="monospace">Re(&lambda;)</text>
              <text x={cx + 6} y={14} fill="#64748b" fontSize="10" fontFamily="monospace">Im(&lambda;)</text>
              <text x={cx + radius + 4} y={cy + 14} fill="#06b6d4" fontSize="9" fontFamily="monospace">|z|=1</text>
            </svg>
          ) : (
            <div className="w-full h-full flex flex-col justify-center space-y-1.5 px-2 overflow-y-auto">
              <span className="text-[10px] font-mono text-slate-400 mb-1">
                Spectre EDMD centré K &isin; R<sup>8&times;8</sup>
              </span>
              {koopmanMetrics.eigenvalues.slice(0, 8).map((ev, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-1.5 rounded bg-slate-950/80 border border-slate-800 text-[10px] font-mono"
                >
                  <span className="text-slate-400">&mu;{idx + 1}</span>
                  <span className="text-cyan-300">
                    {ev.real >= 0 ? `+${ev.real.toFixed(3)}` : ev.real.toFixed(3)}{' '}
                    {ev.imag >= 0 ? `+ ${ev.imag.toFixed(3)}j` : `- ${Math.abs(ev.imag).toFixed(3)}j`}
                  </span>
                  <span
                    className={`font-bold ${
                      ev.magnitude >= 0.90 ? 'text-rose-400' : 'text-slate-400'
                    }`}
                  >
                    |&lambda;|={ev.magnitude.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 w-full space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[10px]">Rayon Spectral |K|<sub>max</sub></span>
              <span className="text-base font-mono font-bold text-cyan-300">
                {koopmanMetrics.maxEigenvalueMagnitude.toFixed(4)}
              </span>
              <span className="text-[10px] text-slate-500 block font-mono">
                {koopmanMetrics.maxEigenvalueMagnitude >= 0.90 ? 'Modes persistants' : 'Modes amortis'}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[10px]">Mémoire Temporelle (ACF)</span>
              <span
                className={`text-base font-mono font-bold ${
                  koopmanMetrics.isNonMarkovianMemory ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                {koopmanMetrics.temporalMemoryIndex.toFixed(3)}
              </span>
              <span className="text-[10px] text-slate-500 block font-mono">
                ACF(1) : {koopmanMetrics.lag1Autocorrelation.toFixed(3)}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 font-medium">Régime de Mémoire :</span>
              <span
                className={`flex items-center space-x-1 font-mono font-semibold ${
                  koopmanMetrics.isNonMarkovianMemory ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                {koopmanMetrics.isNonMarkovianMemory ? (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>MÉMOIRE TEMPORELLE</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>SANS MÉMOIRE (M0)</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {koopmanMetrics.isNonMarkovianMemory
                ? 'Autocorrélation et modes EDMD indiquent une dépendance temporelle passée. Note : la mémoire temporelle (même linéaire M1) est distincte d’une non-localité spatiale et du critère formel BLP de distance de trace.'
                : 'Spectre EDMD amorti à l’intérieur du disque unité et ACF proche de zéro : comportement compatible avec un bruit markovien.'}
            </p>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 bg-slate-900/50 p-2 rounded border border-slate-800/80">
            <span>Observables EDMD : <strong>8 centrées</strong></span>
            <span>Entropie spectrale : <strong>{koopmanMetrics.spectralEntropy.toFixed(3)}</strong></span>
          </div>
        </div>
      </div>
    </div>
  );
};
