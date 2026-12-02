import React, { useState, useMemo } from 'react';
import {
  Radio,
  Sparkles,
  Send,
  Zap,
  CheckCircle2,
} from 'lucide-react';
import {
  ChaosMetrics,
  TDAMetrics,
  ModelComparisonResult,
  TakensParameters,
} from '../types';

interface TransceiverCognitivePanelProps {
  chaosMetrics: ChaosMetrics;
  tdaMetrics: TDAMetrics;
  modelComparison: ModelComparisonResult;
  takensParams: TakensParameters;
}

export const TransceiverCognitivePanel: React.FC<TransceiverCognitivePanelProps> = ({
  chaosMetrics,
  tdaMetrics,
  modelComparison,
  takensParams,
}) => {
  const [dragCoeff, setDragCoeff] = useState<number>(0.54);
  const [amplitudeScaling, setAmplitudeScaling] = useState<number>(0.85);
  const [isSimulatingPulse, setIsSimulatingPulse] = useState<boolean>(false);
  const [pulsePreviewed, setPulsePreviewed] = useState<boolean>(false);
  const [semanticMode, setSemanticMode] = useState<'intuitive' | 'rigorous'>('rigorous');

  const lambda = chaosMetrics.largestLyapunovExponent;
  const persistenceH1 = tdaMetrics.maxH1Persistence;
  const appliedPhaseShiftRad = useMemo(() => {
    return Math.atan(Math.max(-2, Math.min(2, lambda * persistenceH1)));
  }, [lambda, persistenceH1]);

  const peakPowerMw = (amplitudeScaling * 15.0).toFixed(1);

  const handleSimulatePulse = () => {
    setIsSimulatingPulse(true);
    setPulsePreviewed(false);
    setTimeout(() => {
      setIsSimulatingPulse(false);
      setPulsePreviewed(true);
      setTimeout(() => setPulsePreviewed(false), 3500);
    }, 800);
  };

  const translationData = useMemo(() => {
    const winner = modelComparison.winningModel;
    const z = chaosMetrics.surrogateTest.zScore;

    if (winner === 'M2_DETERMINISTIC_NONLINEAR') {
      return {
        conceptPrincipal: 'Dynamique Déterministe Non Linéaire (M2)',
        badge: `M2 RETENU (Z=${z.toFixed(1)})`,
        badgeColor: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
        explicationIntuitive:
          'Un oscillateur complexe dont la trajectoire semble erratique en surface mais suit une géométrie reproductible sous le bruit de mesure.',
        explicationRigoureuse:
          `Les surrogates FFT linéaires sont rejetés (Z = ${z.toFixed(2)} > 2.45) avec un exposant de Rosenstein positif (λmax = +${lambda.toFixed(4)}). Cela soutient une non-linéarité déterministe locale (M2), sans démontrer une non-localité spatiale sans test multi-qubits de Bell.`,
        implication:
          `Dimension D2 ≈ ${chaosMetrics.correlationDimensionD2.toFixed(2)} (Takens recommande m >= ${takensParams.recommendedMinM}). Prédictible à court terme dans l'espace des phases.`,
        analogieSecondaire: 'Attracteur / oscillateur non linéaire masqué sous bruit additif',
      };
    }

    if (winner === 'M1_NON_MARKOVIAN_LINEAR') {
      return {
        conceptPrincipal: 'Bain Stochastique Linéaire à Mémoire Temporelle (M1)',
        badge: `M1 PARCIMONIEUX (Z=${z.toFixed(1)})`,
        badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        explicationIntuitive:
          'Des vagues qui gardent l’inertie de leur passage précédent (mémoire temporelle), tout en restant purement aléatoires et linéaires.',
        explicationRigoureuse:
          `La série présente une autocorrélation temporelle marquée, mais reste indiscernable de ses surrogates FFT à phases aléatoires (Z = ${z.toFixed(2)} < 2.45). L’hypothèse linéaire colorée M1 suffit à expliquer les observations.`,
        implication:
          'Évite les faux positifs de chaos : la mémoire temporelle mesurée ne justifie pas d’invoquer un attracteur chaotique ni un canal non local.',
        analogieSecondaire: 'Processus stochastique AR(p) / bruit coloré sans couplage de phase',
      };
    }

    return {
      conceptPrincipal: 'Bruit Blanc Stationnaire Markovien (M0)',
      badge: `M0 MARKOVIEN (Z=${z.toFixed(1)})`,
      badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
      explicationIntuitive:
        'Un souffle thermique uniforme sans mémoire ni géométrie persistante d’un instant à l’autre.',
      explicationRigoureuse:
        `Autocorrélation négligeable, cycles H1 confinés au niveau du bruit et compatibilité avec les surrogates FFT (Z = ${z.toFixed(2)}). Cohérent avec un bain markovien sans mémoire.`,
      implication:
        'Aucune structure déterministe détectée dans le flux analysé.',
      analogieSecondaire: 'Bruit gaussien i.i.d. / décohérence sans mémoire',
    };
  }, [modelComparison.winningModel, chaosMetrics, takensParams.recommendedMinM, lambda]);

  const pulsePoints = useMemo(() => {
    const ptsI: string[] = [];
    const ptsQ: string[] = [];
    const width = 280;
    const height = 90;
    const cy = height / 2;
    const n = 60;
    const sigma = n / 5;

    for (let idx = 0; idx < n; idx++) {
      const t = idx - n / 2;
      const g = Math.exp(-(t * t) / (2 * sigma * sigma));
      const dg = -(t / (sigma * sigma)) * g * dragCoeff * 4;

      const x = (idx / (n - 1)) * width;
      const yI = cy - g * (height * 0.42) * amplitudeScaling;
      const yQ = cy - dg * (height * 0.42) * amplitudeScaling;

      ptsI.push(`${x},${yI}`);
      ptsQ.push(`${x},${yQ}`);
    }
    return { ptsI: ptsI.join(' '), ptsQ: ptsQ.join(' ') };
  }, [dragCoeff, amplitudeScaling]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* LEFT: MODULE 4 - PROTOTYPE D'ENVELOPPE DRAG HORS LIGNE */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 shadow-xl flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
            <div className="flex items-center space-x-2">
              <Radio className="w-5 h-5 text-amber-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  Module 4 : Protocole DRAG Simulé (Enveloppe Théorique)
                </h3>
                <span className="text-[11px] text-slate-400 font-mono">
                  Synthèse hors ligne d'impulsion — non relié à un QPU matériel
                </span>
              </div>
            </div>
            <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-amber-950/60 text-amber-300 border border-amber-800/80">
              Mode Hors Ligne
            </span>
          </div>

          <div className="bg-slate-900/80 rounded-lg border border-slate-800 p-3 mb-4">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mb-2">
              <span>Enveloppe théorique [I(t) + j·Q(t)]</span>
              <div className="flex items-center space-x-3 text-[10px]">
                <span className="text-cyan-400 font-semibold">• Voie I (Gaussienne)</span>
                <span className="text-rose-400 font-semibold">• Voie Q (DRAG)</span>
              </div>
            </div>
            <div className="relative w-full h-24 bg-slate-950 rounded border border-slate-800/80 overflow-hidden flex items-center justify-center">
              <svg width="280" height="90" className="overflow-visible">
                <line x1="0" y1="45" x2="280" y2="45" stroke="#334155" strokeWidth="1" strokeDasharray="2 2" />
                <polyline fill="none" stroke="#22d3ee" strokeWidth="2" points={pulsePoints.ptsI} />
                <polyline fill="none" stroke="#f43f5e" strokeWidth="1.5" strokeDasharray="3 3" points={pulsePoints.ptsQ} />
              </svg>

              {isSimulatingPulse && (
                <div className="absolute inset-0 bg-amber-500/10 backdrop-blur-[1px] flex items-center justify-center">
                  <div className="text-amber-300 text-xs font-mono font-bold animate-pulse flex items-center space-x-1">
                    <Zap className="w-4 h-4 animate-bounce" />
                    <span>CALCUL D'ENVELOPPE EN COURS...</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="bg-slate-900/60 p-2.5 rounded-lg border border-slate-800 text-xs">
              <span className="text-slate-400 block text-[10px]">Déphasage Calculé (&Delta;&phi;)</span>
              <span className="text-base font-mono font-bold text-amber-300">
                {appliedPhaseShiftRad >= 0 ? `+${appliedPhaseShiftRad.toFixed(3)}` : appliedPhaseShiftRad.toFixed(3)} rad
              </span>
              <span className="text-[10px] text-slate-500 block font-mono">
                arctan(&lambda; &times; H1)
              </span>
            </div>
            <div className="bg-slate-900/60 p-2.5 rounded-lg border border-slate-800 text-xs">
              <span className="text-slate-400 block text-[10px]">Amplitude Nominale (Modèle)</span>
              <span className="text-base font-mono font-bold text-cyan-300">
                {peakPowerMw} mW
              </span>
              <span className="text-[10px] text-slate-500 block font-mono">
                Durée : 160 ns
              </span>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between text-slate-400 font-mono text-[11px]">
              <span>Facteur DRAG (&beta;) :</span>
              <span className="text-slate-200 font-semibold">{dragCoeff.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min="0.1"
              max="1.2"
              step="0.02"
              value={dragCoeff}
              onChange={(e) => setDragCoeff(parseFloat(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-slate-800 mt-4">
          <button
            onClick={handleSimulatePulse}
            disabled={isSimulatingPulse}
            className={`w-full py-2.5 px-4 rounded-lg font-mono text-xs font-semibold flex items-center justify-center space-x-2 transition shadow-lg ${
              isSimulatingPulse
                ? 'bg-amber-600/40 text-amber-200 cursor-not-allowed'
                : 'bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 font-bold'
            }`}
          >
            <Send className="w-4 h-4" />
            <span>
              {isSimulatingPulse
                ? 'Calcul de la séquence DRAG...'
                : 'Simuler la Séquence DRAG (Hors Ligne)'}
            </span>
          </button>

          {pulsePreviewed && (
            <div className="mt-2 p-2 rounded bg-emerald-950/60 border border-emerald-700/60 text-emerald-300 text-[11px] font-mono flex items-center space-x-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Enveloppe DRAG synthétisée localement (simulation hors matériel).</span>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: MODULE 5 - INTERPRÉTEUR ÉPISTÉMIQUE CALIBRÉ */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 shadow-xl flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
            <div className="flex items-center space-x-2">
              <Sparkles className="w-5 h-5 text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  Module 5 : Synthèse Sémantique Calibrée (M0 / M1 / M2)
                </h3>
                <span className="text-[11px] text-slate-400 font-mono">
                  Interprétation bornée aux observables effectivement mesurés
                </span>
              </div>
            </div>
            <div className="flex items-center space-x-1 bg-slate-900 p-0.5 rounded border border-slate-800 text-[10px]">
              <button
                onClick={() => setSemanticMode('rigorous')}
                className={`px-2 py-0.5 rounded font-mono ${
                  semanticMode === 'rigorous' ? 'bg-emerald-600/30 text-emerald-300 font-bold' : 'text-slate-400'
                }`}
              >
                Rigueur
              </button>
              <button
                onClick={() => setSemanticMode('intuitive')}
                className={`px-2 py-0.5 rounded font-mono ${
                  semanticMode === 'intuitive' ? 'bg-emerald-600/30 text-emerald-300 font-bold' : 'text-slate-400'
                }`}
              >
                Analogie
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-900/90 border border-slate-800 mb-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400 font-mono">Hypothèse Retenue :</span>
              <span className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded border ${translationData.badgeColor}`}>
                {translationData.badge}
              </span>
            </div>
            <div className="text-sm font-bold text-slate-100 font-mono">
              {translationData.conceptPrincipal}
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-900/60 border border-slate-800/90 mb-3 space-y-2">
            <div className="flex items-center space-x-1.5 text-xs text-emerald-300 font-semibold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{semanticMode === 'intuitive' ? 'Analogie Intuitive :' : 'Lecture Scientifique :'}</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {semanticMode === 'intuitive' ? translationData.explicationIntuitive : translationData.explicationRigoureuse}
            </p>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-3 rounded-lg bg-slate-900/40 border border-slate-800 space-y-1">
              <span className="text-[11px] font-semibold text-slate-300 block">
                Portée &amp; Limites :
              </span>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {translationData.implication}
              </p>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-900/40 border border-slate-800/80 flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>Classe physique :</span>
              <span className="text-slate-300 font-medium truncate ml-2">
                {translationData.analogieSecondaire}
              </span>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-800 mt-4 flex items-center justify-between text-[11px] font-mono text-slate-500">
          <span>Critère : <strong>M0 / M1 / M2 + Surrogates FFT</strong></span>
          <span className="text-cyan-400">Portée bornée</span>
        </div>
      </div>
    </div>
  );
};
