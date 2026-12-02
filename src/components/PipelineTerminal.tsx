import React, { useState, useEffect } from 'react';
import { Terminal, Play, RotateCcw } from 'lucide-react';
import { SimulationResult } from '../types';

interface PipelineTerminalProps {
  simulation: SimulationResult;
}

interface LogEntry {
  timestamp: string;
  level: 'INFO' | 'SUCCESS' | 'WARN' | 'DATA';
  message: string;
}

export const PipelineTerminal: React.FC<PipelineTerminalProps> = ({ simulation }) => {
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [progress, setProgress] = useState<number>(0);
  const [done, setDone] = useState<boolean>(false);

  const runPipelineExecution = () => {
    setIsRunning(true);
    setProgress(0);
    setLogs([]);
    setDone(false);

    const now = () => new Date().toISOString().substring(11, 19);
    const {
      provenance,
      regimeLabel,
      rawTimeSeries,
      takensParams,
      chaosMetrics,
      tdaMetrics,
      koopmanMetrics,
      densityMatrix,
      modelComparison,
    } = simulation;

    const winner = modelComparison.winningModel;
    const isM2 = winner === 'M2_DETERMINISTIC_NONLINEAR';

    const steps = [
      {
        pct: 15,
        delay: 150,
        log: {
          timestamp: now(),
          level: 'INFO',
          message: `Étape 1/6 : Provenance = ${provenance === 'external_upload' ? 'DONNÉES EXTERNES (Test Aveugle)' : 'SIMULATION SYNTHÉTIQUE'} | ${regimeLabel}`,
        },
      },
      {
        pct: 30,
        delay: 350,
        log: {
          timestamp: now(),
          level: 'DATA',
          message: `-> ${rawTimeSeries.length} points temporels normalisés transmis au pipeline aveugle.`,
        },
      },
      {
        pct: 48,
        delay: 600,
        log: {
          timestamp: now(),
          level: 'DATA',
          message: `Étape 2/6 (Takens) : tau_AMI=${takensParams.timeDelayTau} | m=${takensParams.embeddingDimensionM} | D2=${chaosMetrics.correlationDimensionD2.toFixed(2)} (Takens m_min=${takensParams.recommendedMinM} -> ${takensParams.takensConditionSatisfied ? 'SATISFAIT' : 'PROJECTION PARTIELLE'})`,
        },
      },
      {
        pct: 64,
        delay: 850,
        log: {
          timestamp: now(),
          level: isM2 ? 'WARN' : 'DATA',
          message: `Étape 3/6 (Rosenstein + Surrogates FFT) : lambda_max=${chaosMetrics.largestLyapunovExponent >= 0 ? '+' : ''}${chaosMetrics.largestLyapunovExponent.toFixed(4)} | Z_surr=${chaosMetrics.surrogateTest.zScore.toFixed(2)} (p=${chaosMetrics.surrogateTest.pValueApprox.toFixed(4)}) -> ${chaosMetrics.surrogateTest.rejectsLinearStochasticH0 ? 'H0 LINÉAIRE REJETÉE' : 'COMPATIBLE H0 LINÉAIRE'}`,
        },
      },
      {
        pct: 80,
        delay: 1100,
        log: {
          timestamp: now(),
          level: 'DATA',
          message: `Étape 4/6 (TDA Z2 & EDMD) : H1_max=${tdaMetrics.maxH1Persistence.toFixed(3)} (surr=${tdaMetrics.surrogateMaxH1Persistence.toFixed(3)}) | |K|_max=${koopmanMetrics.maxEigenvalueMagnitude.toFixed(4)} | ACF(1)=${koopmanMetrics.lag1Autocorrelation.toFixed(3)}`,
        },
      },
      {
        pct: 92,
        delay: 1350,
        log: {
          timestamp: now(),
          level: 'DATA',
          message: `Étape 5/6 (Matrice rho 4x4) : Tr(rho)=${densityMatrix.trace.toFixed(4)} | Tr(rho^2)=${densityMatrix.purity.toFixed(4)} | S(rho)=${densityMatrix.vonNeumannEntropy.toFixed(4)} | C=${densityMatrix.concurrence.toFixed(4)} | lambda_min=${densityMatrix.minEigenvalue.toFixed(4)}`,
        },
      },
      {
        pct: 100,
        delay: 1600,
        log: {
          timestamp: now(),
          level: isM2 ? 'WARN' : 'SUCCESS',
          message: `Étape 6/6 (Arbitrage M0/M1/M2) : Modèle retenu = ${winner}. ${modelComparison.epistemicSummary}`,
        },
      },
    ];

    steps.forEach(({ pct, delay, log }) => {
      setTimeout(() => {
        setProgress(pct);
        setLogs((prev) => [...prev, log as LogEntry]);
        if (pct === 100) {
          setIsRunning(false);
          setDone(true);
        }
      }, delay);
    });
  };

  useEffect(() => {
    runPipelineExecution();
  }, [simulation]);

  const winner = simulation.modelComparison.winningModel;

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shadow-2xl flex flex-col h-[520px]">
      <div className="bg-slate-900 border-b border-slate-800 px-4 py-2.5 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <Terminal className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-mono font-semibold text-slate-200">
            Journal du Pipeline Aveugle [scripts/run_offline_pipeline.py]
          </span>
        </div>
        <button
          onClick={runPipelineExecution}
          disabled={isRunning}
          className={`flex items-center space-x-1.5 px-3 py-1 rounded text-xs font-mono transition ${
            isRunning
              ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
              : 'bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 border border-emerald-500/40'
          }`}
        >
          {isRunning ? <RotateCcw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          <span>{isRunning ? 'Analyse...' : 'Relancer le Journal'}</span>
        </button>
      </div>

      {isRunning && (
        <div className="w-full bg-slate-900 h-1">
          <div className="bg-emerald-500 h-1 transition-all duration-300" style={{ width: `${progress}%` }} />
        </div>
      )}

      <div className="flex-1 p-4 font-mono text-xs overflow-y-auto space-y-2 bg-slate-950/90 text-slate-300 select-text">
        <div className="text-slate-500 border-b border-slate-800 pb-2">
          Sortie alignée sur les calculs numériques réels exécutés dans le moteur TypeScript (sans valeurs codées en dur).
        </div>

        {logs.map((log, idx) => {
          let badgeColor = 'text-cyan-400';
          if (log.level === 'WARN') badgeColor = 'text-rose-400 font-bold';
          if (log.level === 'SUCCESS') badgeColor = 'text-emerald-400 font-bold';
          if (log.level === 'DATA') badgeColor = 'text-purple-400';

          return (
            <div key={idx} className="flex items-start space-x-2 leading-relaxed">
              <span className="text-slate-600 select-none">[{log.timestamp}]</span>
              <span className={`select-none ${badgeColor}`}>[{log.level}]</span>
              <span className="text-slate-200">{log.message}</span>
            </div>
          );
        })}

        {done && (
          <div className="mt-4 p-3 rounded-lg border bg-slate-900/90 font-mono text-xs space-y-2 border-slate-700">
            <div className="text-slate-300 font-bold flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span>SYNTHÈSE DU DIAGNOSTIC AVEUGLE :</span>
              <span className="text-xs text-cyan-300">{winner}</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1">
              <div>
                <span className="text-slate-500 block text-[10px]">Exposant &lambda;<sub>max</sub></span>
                <span className="font-bold text-slate-100">
                  {simulation.chaosMetrics.largestLyapunovExponent.toFixed(4)}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Surrogate Z-score</span>
                <span className="text-slate-200 font-bold">
                  {simulation.chaosMetrics.surrogateTest.zScore.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Pureté exacte Tr(&rho;&sup2;)</span>
                <span className="text-emerald-300 font-bold">
                  {simulation.densityMatrix.purity.toFixed(4)}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Cycle H<sub>1</sub> Max</span>
                <span className="text-purple-300 font-bold">
                  {simulation.tdaMetrics.maxH1Persistence.toFixed(3)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
