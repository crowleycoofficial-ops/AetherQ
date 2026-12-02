import React from 'react';
import {
  ChaosMetrics,
  ModelComparisonResult,
  TakensParameters,
  WinningModelId,
} from '../types';
import { Scale, CheckCircle2, AlertTriangle, TrendingUp } from 'lucide-react';

interface ModelComparisonViewProps {
  modelComparison: ModelComparisonResult;
  chaosMetrics: ChaosMetrics;
  takensParams: TakensParameters;
}

const MODEL_STYLES: Record<WinningModelId, { border: string; bar: string; badge: string }> = {
  M0_MARKOVIAN: {
    border: 'border-emerald-500/40 bg-emerald-950/20',
    bar: 'bg-emerald-500',
    badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  M1_NON_MARKOVIAN_LINEAR: {
    border: 'border-amber-500/40 bg-amber-950/20',
    bar: 'bg-amber-500',
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
  M2_DETERMINISTIC_NONLINEAR: {
    border: 'border-rose-500/40 bg-rose-950/20',
    bar: 'bg-rose-500',
    badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
};

export const ModelComparisonView: React.FC<ModelComparisonViewProps> = ({
  modelComparison,
  chaosMetrics,
  takensParams,
}) => {
  const { surrogateTest, dimensionSaturation } = chaosMetrics;

  return (
    <section
      aria-label="Comparaison de modèles et tests statistiques"
      className="bg-slate-950 border border-slate-800 rounded-xl p-5 shadow-xl space-y-5"
    >
      {/* En-tête */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="flex items-center space-x-2.5">
          <Scale className="w-5 h-5 text-cyan-400" />
          <div>
            <h2 className="text-sm font-bold text-slate-100">
              Arbitrage Statistique : Modèles Concurrents (M0 vs M1 vs M2) &amp; Tests de Validité
            </h2>
            <p className="text-xs text-slate-400">
              Comparaison aveugle sans connaissance du générateur : bruit markovien, bain coloré linéaire ou dynamique non linéaire.
            </p>
          </div>
        </div>
        <span
          className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold border ${
            MODEL_STYLES[modelComparison.winningModel].badge
          }`}
        >
          Modèle retenu : {modelComparison.winningModel}
        </span>
      </div>

      {/* Grille principale : M0/M1/M2 à gauche + Surrogates & Saturation D2 à droite */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Colonnes de score M0 / M1 / M2 */}
        <div className="lg:col-span-6 space-y-3">
          {modelComparison.modelScores.map((model) => {
            const isWinner = model.id === modelComparison.winningModel;
            const style = MODEL_STYLES[model.id];
            return (
              <div
                key={model.id}
                className={`p-3.5 rounded-lg border transition ${
                  isWinner ? style.border : 'border-slate-800 bg-slate-900/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-mono font-bold text-slate-100">
                    {model.label}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-200">
                    Score {model.likelihoodScore}/100
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden mb-2">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                    style={{ width: `${model.likelihoodScore}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-400 mb-2">{model.description}</p>
                <div className="flex flex-wrap gap-1.5">
                  {model.criteriaMet.map((crit, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-[10px] font-mono text-slate-300"
                    >
                      {crit}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Colonne droite : Surrogates FFT + Saturation D2(m) */}
        <div className="lg:col-span-6 flex flex-col gap-4">
          {/* Test de Surrogates FFT (Theiler) */}
          <div className="p-4 rounded-lg bg-slate-900/70 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono font-semibold text-cyan-300">
                Test de Surrogates par Randomisation de Phases FFT (Theiler, H0 linéaire)
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                  surrogateTest.rejectsLinearStochasticH0
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                }`}
              >
                {surrogateTest.rejectsLinearStochasticH0
                  ? 'H0 REJETÉE (Non-Linéaire)'
                  : 'COMPATIBLE LINÉAIRE (H0)'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">&lambda;<sub>obs</sub></span>
                <span className="font-bold text-slate-100">
                  {surrogateTest.observedLambdaMax >= 0
                    ? `+${surrogateTest.observedLambdaMax.toFixed(4)}`
                    : surrogateTest.observedLambdaMax.toFixed(4)}
                </span>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">&lambda;<sub>surr</sub> (&mu;&plusmn;&sigma;)</span>
                <span className="font-bold text-slate-300">
                  {surrogateTest.surrogateMeanLambda.toFixed(3)} &plusmn; {surrogateTest.surrogateStdLambda.toFixed(3)}
                </span>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Z-score (Theiler)</span>
                <span
                  className={`font-bold ${
                    surrogateTest.zScore > 2.0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {surrogateTest.zScore.toFixed(2)}
                </span>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">p-value approx.</span>
                <span className="font-bold text-cyan-300">{surrogateTest.pValueApprox.toFixed(4)}</span>
              </div>
            </div>
          </div>

          {/* Courbe / Tableau de Saturation D2(m) & Critère de Takens */}
          <div className="p-4 rounded-lg bg-slate-900/70 border border-slate-800 space-y-3 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-purple-400" />
                <span className="text-xs font-mono font-semibold text-purple-300">
                  Saturation D<sub>2</sub>(m) &amp; Critère de Takens (m &gt; 2D<sub>2</sub>)
                </span>
              </div>
              <span
                className={`flex items-center space-x-1 text-[10px] font-mono px-2 py-0.5 rounded border ${
                  takensParams.takensConditionSatisfied
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {takensParams.takensConditionSatisfied ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <AlertTriangle className="w-3 h-3" />
                )}
                <span>
                  m={takensParams.embeddingDimensionM} vs m<sub>min</sub>={takensParams.recommendedMinM}
                </span>
              </span>
            </div>

            {/* Tableau compact m = 2..6 */}
            <div className="grid grid-cols-5 gap-2 text-center font-mono">
              {dimensionSaturation.map((pt) => {
                const isSelected = pt.m === takensParams.embeddingDimensionM;
                const barHeight = Math.min(100, Math.round((pt.d2 / 6) * 100));
                return (
                  <div
                    key={pt.m}
                    className={`p-2 rounded border ${
                      isSelected
                        ? 'border-cyan-500/60 bg-cyan-950/30'
                        : 'border-slate-800 bg-slate-950/80'
                    }`}
                  >
                    <div className="text-[10px] text-slate-400">m = {pt.m}</div>
                    <div className="h-10 w-full flex items-end justify-center my-1">
                      <div
                        className={`w-4 rounded-t ${isSelected ? 'bg-cyan-400' : 'bg-purple-500/70'}`}
                        style={{ height: `${Math.max(12, barHeight)}%` }}
                      />
                    </div>
                    <div className="text-xs font-bold text-slate-100">{pt.d2.toFixed(2)}</div>
                    <div className="text-[9px] text-slate-500">FNN {(pt.fnnFraction * 100).toFixed(0)}%</div>
                  </div>
                );
              })}
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              {takensParams.takensConditionSatisfied
                ? `La dimension de plongement m = ${takensParams.embeddingDimensionM} satisfait le seuil générique de Takens (m > 2·D2). La projection 3D ci-dessus reste une vue réduite.`
                : `Avertissement géométrique : avec D2 = ${chaosMetrics.correlationDimensionD2.toFixed(2)}, le théorème de Takens exige m >= ${takensParams.recommendedMinM} pour éviter les auto-intersections (la vue 3D à m=3 est une projection partielle).`}
            </p>
          </div>
        </div>
      </div>

      {/* Synthèse épistémique */}
      <div className="p-3.5 rounded-lg bg-slate-900/90 border border-slate-800 text-xs text-slate-300 leading-relaxed">
        <span className="font-mono font-bold text-cyan-300 mr-2">[Note Épistémique]</span>
        {modelComparison.epistemicSummary}
      </div>
    </section>
  );
};
