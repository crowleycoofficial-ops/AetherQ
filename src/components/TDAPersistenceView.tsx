import React, { useState } from 'react';
import { TDAMetrics } from '../types';
import { Activity, ShieldAlert, CheckCircle2 } from 'lucide-react';

interface TDAPersistenceViewProps {
  tdaMetrics: TDAMetrics;
  h0Points: { birth: number; death: number }[];
  h1Points: { birth: number; death: number }[];
}

export const TDAPersistenceView: React.FC<TDAPersistenceViewProps> = ({
  tdaMetrics,
  h0Points,
  h1Points,
}) => {
  const [activeTab, setActiveTab] = useState<'diagram' | 'barcode'>('diagram');

  const size = 280;
  const padding = 34;
  const maxVal = 1.0;

  const toSvgX = (val: number) => padding + (val / maxVal) * (size - 2 * padding);
  const toSvgY = (val: number) => size - padding - (val / maxVal) * (size - 2 * padding);

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col h-full shadow-lg">
      <div className="flex items-center justify-between mb-3 border-b border-slate-800/80 pb-2">
        <div className="flex items-center space-x-2">
          <Activity className="w-4 h-4 text-purple-400" />
          <h3 className="text-sm font-semibold text-slate-200">
            Homologie Persistante (TDA - Vietoris-Rips sur Z<sub>2</sub>)
          </h3>
        </div>
        <div className="flex items-center space-x-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-xs">
          <button
            onClick={() => setActiveTab('diagram')}
            className={`px-2 py-0.5 rounded ${
              activeTab === 'diagram' ? 'bg-purple-600/30 text-purple-300 font-medium' : 'text-slate-400'
            }`}
          >
            Diagramme
          </button>
          <button
            onClick={() => setActiveTab('barcode')}
            className={`px-2 py-0.5 rounded ${
              activeTab === 'barcode' ? 'bg-purple-600/30 text-purple-300 font-medium' : 'text-slate-400'
            }`}
          >
            Code-barres
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col md:flex-row items-center gap-4">
        <div className="relative w-full max-w-[300px] aspect-square bg-slate-900/60 rounded-lg border border-slate-800 p-2 flex items-center justify-center">
          {activeTab === 'diagram' ? (
            <svg width={size} height={size} className="overflow-visible">
              <line x1={padding} y1={size - padding} x2={size - padding} y2={size - padding} stroke="#475569" strokeWidth="1.5" />
              <line x1={padding} y1={padding} x2={padding} y2={size - padding} stroke="#475569" strokeWidth="1.5" />
              <line x1={padding} y1={size - padding} x2={size - padding} y2={padding} stroke="#64748b" strokeWidth="1.5" strokeDasharray="4 4" />
              <polygon
                points={`${padding},${size - padding} ${size - padding},${padding} ${padding},${padding}`}
                fill="rgba(168, 85, 247, 0.04)"
              />

              {h0Points.map((pt, i) => (
                <circle
                  key={`h0-${i}`}
                  cx={toSvgX(pt.birth)}
                  cy={toSvgY(pt.death)}
                  r="2.8"
                  fill="#38bdf8"
                  opacity="0.6"
                />
              ))}

              {h1Points.map((pt, i) => {
                const persistence = pt.death - pt.birth;
                const isSignificant = persistence > Math.max(0.14, tdaMetrics.surrogateMaxH1Persistence);
                return (
                  <g key={`h1-${i}`}>
                    <circle
                      cx={toSvgX(pt.birth)}
                      cy={toSvgY(pt.death)}
                      r={isSignificant ? '5' : '3.5'}
                      fill={isSignificant ? '#f43f5e' : '#a855f7'}
                      stroke={isSignificant ? '#ffe4e6' : 'none'}
                      strokeWidth={isSignificant ? '1.5' : '0'}
                      opacity={isSignificant ? '0.95' : '0.65'}
                    />
                    {isSignificant && (
                      <line
                        x1={toSvgX(pt.birth)}
                        y1={toSvgY(pt.death)}
                        x2={toSvgX((pt.birth + pt.death) / 2)}
                        y2={toSvgY((pt.birth + pt.death) / 2)}
                        stroke="#f43f5e"
                        strokeWidth="1"
                        strokeDasharray="2 2"
                      />
                    )}
                  </g>
                );
              })}

              <text x={size / 2} y={size - 8} fill="#94a3b8" fontSize="10" textAnchor="middle" fontFamily="monospace">
                Naissance (&epsilon;birth)
              </text>
              <text
                x={-size / 2}
                y={14}
                fill="#94a3b8"
                fontSize="10"
                textAnchor="middle"
                transform="rotate(-90)"
                fontFamily="monospace"
              >
                Mort (&epsilon;death)
              </text>
            </svg>
          ) : (
            <div className="w-full h-full flex flex-col justify-center space-y-1.5 px-2">
              <span className="text-[10px] font-mono text-slate-400 mb-1">
                Code-barres Betti &beta;<sub>1</sub> (Filtration Vietoris-Rips)
              </span>
              {h1Points.slice(0, 10).map((pt, i) => {
                const startPct = (pt.birth / maxVal) * 100;
                const widthPct = Math.max(4, ((pt.death - pt.birth) / maxVal) * 100);
                const isPersistent = pt.death - pt.birth > Math.max(0.14, tdaMetrics.surrogateMaxH1Persistence);
                return (
                  <div key={i} className="w-full h-3 bg-slate-950/80 rounded relative overflow-hidden">
                    <div
                      className={`h-full rounded ${
                        isPersistent ? 'bg-gradient-to-r from-rose-500 to-amber-400' : 'bg-purple-500/50'
                      }`}
                      style={{
                        marginLeft: `${startPct}%`,
                        width: `${widthPct}%`,
                      }}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex-1 w-full space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">Persistance H<sub>1</sub> Max</span>
              <span className="text-base font-mono font-bold text-purple-300">
                {tdaMetrics.maxH1Persistence.toFixed(3)}
              </span>
              <span className="text-[10px] text-slate-500 font-mono block">
                Surrogate : {tdaMetrics.surrogateMaxH1Persistence.toFixed(3)}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block text-[11px]">Distance Wasserstein</span>
              <span className="text-base font-mono font-bold text-amber-300">
                {tdaMetrics.wassersteinDistanceToNoise.toFixed(3)}
              </span>
              <span className="text-[10px] text-slate-500 font-mono block">
                Cycles significatifs : {tdaMetrics.betti1Max}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 font-medium">Structure Cyclique H<sub>1</sub> :</span>
              <span
                className={`flex items-center space-x-1 font-mono font-semibold ${
                  tdaMetrics.hasSignificantCyclicStructure ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {tdaMetrics.hasSignificantCyclicStructure ? (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>CYCLES PERSISTANTS</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>BRUIT TOPOLOGIQUE</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {tdaMetrics.hasSignificantCyclicStructure
                ? 'Des cycles fermés (H1) persistent au-delà du niveau observé sur un surrogate FFT. Remarque : H1 caractérise la géométrie cyclique du nuage plongé, pas une non-localité spatiale.'
                : 'Les paires H1 ne dépassent pas significativement le bruit topologique d’un surrogate gaussien.'}
            </p>
          </div>

          <div className="flex items-center space-x-4 pt-1 text-[11px] text-slate-400 font-mono">
            <div className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" />
              <span>H<sub>0</sub> : Composantes</span>
            </div>
            <div className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
              <span>H<sub>1</sub> : Cycles (Z<sub>2</sub>)</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
