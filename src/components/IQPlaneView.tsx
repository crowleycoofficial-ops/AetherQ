import React, { useState, useMemo } from 'react';
import { IQSample, DataProvenance } from '../types';
import { Radio, Zap } from 'lucide-react';

interface IQPlaneViewProps {
  iqCloud: IQSample[];
  rawWaveform: number[];
  provenance: DataProvenance;
  hasExplicitIQ?: boolean;
  signalKindLabel?: string;
}

export const IQPlaneView: React.FC<IQPlaneViewProps> = ({
  iqCloud,
  rawWaveform,
  provenance,
  hasExplicitIQ = false,
  signalKindLabel,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'iq_plane' | 'waveform'>('iq_plane');

  const width = 300;
  const height = 250;
  const cx = width / 2;
  const cy = height / 2;
  const scale = 78;

  const groundCount = iqCloud.filter((s) => s.stateAssigned === 0).length;
  const excitedCount = iqCloud.length - groundCount;
  const pExcited = iqCloud.length > 0 ? (excitedCount / iqCloud.length) * 100 : 0;

  // Calcul empirique réel du SNR de séparation des centroïdes |0> et |1>
  const { empiricalSnrDb, meanResidual } = useMemo(() => {
    if (iqCloud.length === 0) return { empiricalSnrDb: 0, meanResidual: 0 };
    const meanRes = iqCloud.reduce((acc, s) => acc + s.residualDistance, 0) / iqCloud.length;
    const centroidSep = hasExplicitIQ
      ? Math.max(
          0.25,
          (() => {
            const g = iqCloud.filter((s) => s.stateAssigned === 0);
            const e = iqCloud.filter((s) => s.stateAssigned === 1);
            if (!g.length || !e.length) return 1.0;
            const gi = g.reduce((a, b) => a + b.i, 0) / g.length;
            const gq = g.reduce((a, b) => a + b.q, 0) / g.length;
            const ei = e.reduce((a, b) => a + b.i, 0) / e.length;
            const eq = e.reduce((a, b) => a + b.q, 0) / e.length;
            return Math.hypot(ei - gi, eq - gq);
          })()
        )
      : Math.hypot(0.72 - -0.65, 0.38 - -0.25);
    const snr = 20 * Math.log10(centroidSep / Math.max(0.05, meanRes * 2));
    return { empiricalSnrDb: snr, meanResidual: meanRes };
  }, [iqCloud, hasExplicitIQ]);

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col h-full shadow-lg">
      <div className="flex items-center justify-between mb-3 border-b border-slate-800/80 pb-2">
        <div className="flex items-center space-x-2">
          <Radio className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-200">
            {hasExplicitIQ
              ? 'Plan IQ Réel Mappé (I, Q) & Signal x(t)'
              : 'Projection IQ Dispersive & Signal Temporel x(t)'}
          </h3>
        </div>
        <div className="flex items-center space-x-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-xs">
          <button
            onClick={() => setActiveSubTab('iq_plane')}
            className={`px-2 py-0.5 rounded ${
              activeSubTab === 'iq_plane' ? 'bg-cyan-600/30 text-cyan-300 font-medium' : 'text-slate-400'
            }`}
          >
            Plan IQ
          </button>
          <button
            onClick={() => setActiveSubTab('waveform')}
            className={`px-2 py-0.5 rounded ${
              activeSubTab === 'waveform' ? 'bg-cyan-600/30 text-cyan-300 font-medium' : 'text-slate-400'
            }`}
          >
            Signal x(t)
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col md:flex-row items-center gap-4">
        <div className="relative w-full max-w-[300px] h-[250px] bg-slate-900/60 rounded-lg border border-slate-800 p-2 flex items-center justify-center overflow-hidden">
          {activeSubTab === 'iq_plane' ? (
            <svg width={width} height={height} className="overflow-visible">
              <line x1={0} y1={cy} x2={width} y2={cy} stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
              <line x1={cx} y1={0} x2={cx} y2={height} stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />

              {!hasExplicitIQ && (
                <>
                  <circle cx={cx - 0.65 * scale} cy={cy + 0.25 * scale} r="16" fill="rgba(56, 189, 248, 0.15)" stroke="#38bdf8" strokeWidth="1" strokeDasharray="2 2" />
                  <text x={cx - 0.65 * scale} y={cy + 0.25 * scale + 4} fill="#38bdf8" fontSize="10" textAnchor="middle" fontFamily="monospace">|0⟩</text>

                  <circle cx={cx + 0.72 * scale} cy={cy - 0.38 * scale} r="16" fill="rgba(244, 63, 94, 0.15)" stroke="#f43f5e" strokeWidth="1" strokeDasharray="2 2" />
                  <text x={cx + 0.72 * scale} y={cy - 0.38 * scale + 4} fill="#f43f5e" fontSize="10" textAnchor="middle" fontFamily="monospace">|1⟩</text>
                </>
              )}

              {iqCloud.map((sample, idx) => {
                const px = cx + sample.i * scale;
                const py = cy - sample.q * scale;
                const isGround = sample.stateAssigned === 0;
                return (
                  <circle
                    key={idx}
                    cx={px}
                    cy={py}
                    r={hasExplicitIQ ? 2.2 : sample.residualDistance > 0.45 ? 2.8 : 2.0}
                    fill={isGround ? '#38bdf8' : '#f43f5e'}
                    opacity={0.72}
                  />
                );
              })}

              <text x={width - 34} y={cy - 6} fill="#64748b" fontSize="10" fontFamily="monospace">I (norm.)</text>
              <text x={cx + 6} y={14} fill="#64748b" fontSize="10" fontFamily="monospace">Q (norm.)</text>
            </svg>
          ) : (
            <svg width={width} height={height} className="overflow-visible">
              <line x1={0} y1={cy} x2={width} y2={cy} stroke="#334155" strokeWidth="1" />
              <polyline
                fill="none"
                stroke="#22d3ee"
                strokeWidth="1.5"
                points={rawWaveform
                  .slice(0, 180)
                  .map((val, idx) => {
                    const x = (idx / Math.max(1, Math.min(180, rawWaveform.length) - 1)) * width;
                    const maxAbs = Math.max(1e-6, ...rawWaveform.slice(0, 180).map((v) => Math.abs(v)));
                    const y = cy - (val / maxAbs) * 90;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              <text x={10} y={20} fill="#67e8f9" fontSize="10" fontFamily="monospace">
                Série active ({rawWaveform.length} pts)
              </text>
            </svg>
          )}
        </div>

        <div className="flex-1 w-full space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">Échantillons IQ</span>
              <span className="text-base font-mono font-bold text-cyan-300">{iqCloud.length}</span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">
                {hasExplicitIQ ? 'Partition IQ >= 0' : 'Assignation |1⟩'}
              </span>
              <span className="text-base font-mono font-bold text-rose-300">{pExcited.toFixed(1)}%</span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1">
            <div className="flex items-center space-x-1.5 text-slate-300 font-medium">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {hasExplicitIQ
                  ? `Canaux I/Q Mappés (${signalKindLabel || 'données importées'}) :`
                  : provenance === 'external_upload'
                  ? 'Projection en Quadrature du Flux Externe :'
                  : 'Modèle de Lecture Dispersive Synthétique :'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {hasExplicitIQ
                ? 'Coordonnées (I, Q) authentiques issues des colonnes mappées et centrées-réduites pour l’affichage, sans injection de centroïdes synthétiques.'
                : 'Projection bidimensionnelle (x(t), x(t+1)) autour de deux centroïdes dispersifs de référence |0⟩ et |1⟩. Permet de visualiser l’étalement résiduel avant seuillage binaire.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 bg-slate-900/50 p-2 rounded border border-slate-800/80">
            <span className="whitespace-nowrap">SNR : <strong>{empiricalSnrDb.toFixed(1)} dB</strong></span>
            <span className="whitespace-nowrap">Dispersion : <strong>{meanResidual.toFixed(3)}</strong></span>
          </div>
        </div>
      </div>
    </div>
  );
};
