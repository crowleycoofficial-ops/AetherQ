/**
 * Orchestrateur @google/genai côté serveur pour AETHER-Q.
 * Utilise exclusivement le SDK officiel @google/genai (gemini-4-hydrogen)
 * avec schémas JSON contraints et sans jamais masquer l'absence de clé API.
 */

import { GoogleGenAI, Type } from '@google/genai';
import type {
  ExperimentAction,
  ExtractedAgentObservation,
} from '../active_experiment_design/activeExperimentAgent';
import type {
  EpisodicMemoryEntry,
  LearnedRule,
  LearningConsolidation,
  OrchestrationStepTrace,
  PlannerDecision,
} from './types';

export const AETHERQ_GEMINI_MODEL = 'gemini-4-hydrogen' as const;

export interface AgentPlannerClient {
  readonly modelName: string;
  isConfigured(): boolean;
  planNextAction(input: {
    goal: string;
    step: number;
    maxSteps: number;
    observation: ExtractedAgentObservation;
    actions: readonly ExperimentAction[];
    qRowForCurrentState: readonly number[];
    learnedRules: readonly LearnedRule[];
    recentEpisodes: readonly EpisodicMemoryEntry[];
    traces: readonly OrchestrationStepTrace[];
  }): Promise<PlannerDecision>;
  consolidateLearning(input: {
    goal: string;
    decision: PlannerDecision;
    episode: EpisodicMemoryEntry;
  }): Promise<LearningConsolidation>;
}

export class MissingGeminiKeyError extends Error {
  readonly code = 'MISSING_GEMINI_API_KEY' as const;
  constructor() {
    super(
      'Clé GEMINI_API_KEY non configurée côté serveur. Configurez-la dans Settings > Secrets pour activer l’orchestration @google/genai ; la file de calcul et le Q-learning local restent disponibles.'
    );
    this.name = 'MissingGeminiKeyError';
  }
}

export class GeminiSdkPlannerClient implements AgentPlannerClient {
  readonly modelName = AETHERQ_GEMINI_MODEL;

  private getApiKey(): string {
    return (process.env.GEMINI_API_KEY ?? '').trim();
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  private createClient(): GoogleGenAI {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new MissingGeminiKeyError();
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  private extractFriendlyError(err: unknown): Error {
    const raw = err instanceof Error ? err.message : String(err);
    try {
      const parsed = JSON.parse(raw) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error?.message) {
        const code = parsed.error.code ? `${parsed.error.code} ` : '';
        const status = parsed.error.status ? `(${parsed.error.status}) ` : '';
        return new Error(`Service Gemini ${code}${status}: ${parsed.error.message}`);
      }
    } catch {
      // Message texte standard
    }
    return err instanceof Error ? err : new Error(raw);
  }

  private async callWithBackoff<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
    let delayMs = 600;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED');
        if (!isTransient || attempt === maxAttempts) {
          throw this.extractFriendlyError(err);
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        delayMs *= 2;
      }
    }
    throw new Error('Échec de l’appel Gemini après tentatives.');
  }

  async planNextAction(input: {
    goal: string;
    step: number;
    maxSteps: number;
    observation: ExtractedAgentObservation;
    actions: readonly ExperimentAction[];
    qRowForCurrentState: readonly number[];
    learnedRules: readonly LearnedRule[];
    recentEpisodes: readonly EpisodicMemoryEntry[];
    traces: readonly OrchestrationStepTrace[];
  }): Promise<PlannerDecision> {
    const ai = this.createClient();

    const compactActions = input.actions.map((a, idx) => ({
      action_id: a.action_id,
      regime: a.parameters.regime,
      noiseLevel: a.parameters.noiseLevel,
      sampleCount: a.parameters.sampleCount,
      cost: a.cost,
      currentQ: Number((input.qRowForCurrentState[idx] ?? 0).toFixed(4)),
    }));

    const payload = {
      goal: input.goal,
      step: input.step,
      maxSteps: input.maxSteps,
      currentObservation: {
        posterior: input.observation.posterior,
        normalizedEntropy: input.observation.normalizedEntropy,
        dataQuality: input.observation.dataQuality,
        memoryIndex: input.observation.memoryIndex,
        gates: input.observation.gates,
      },
      calibratedCatalog: compactActions,
      learnedRules: input.learnedRules.slice(0, 5),
      recentEpisodes: input.recentEpisodes.slice(0, 5),
      sessionTraces: input.traces.map((t) => ({
        step: t.step,
        toolName: t.toolName,
        summary: t.summary,
      })),
    };

    const response = await this.callWithBackoff(() =>
      ai.models.generateContent({
        model: this.modelName,
        contents: `Planifie la prochaine étape sur le simulateur validé AETHER-Q.\n${JSON.stringify(
          payload,
          null,
          2
        )}`,
        config: {
          systemInstruction:
            "Tu es l'orchestrateur scientifique serveur d'AETHER-Q. Choisis exactement une action atomique : 'run_simulator_holdout_step' pour exécuter une sonde calibrée sur le simulateur hors ligne avec validation hold-out, 'experiment_a_signatures' pour tester les signatures déterministes vs surrogates FFT et contrôle M0, 'experiment_b_inter_datasets' pour comparer les invariants entre acquisitions, 'experiment_c_parameter_sweep' pour tester la stabilité (fenêtre, m, tau), 'propose_experiment_config' pour soumettre une proposition nécessitant approbation humaine, 'evaluate_current_observation' pour évaluer l'observation courante, ou 'FINISH' (toolName='none') lorsque l'objectif est atteint. Ne revendique jamais une preuve de déterminisme physique ou de non-localité à partir de l'entropie H ou d'une signature mathématique.",
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reasoning: { type: Type.STRING },
              actionType: {
                type: Type.STRING,
                description: 'CALL_TOOL ou FINISH',
              },
              toolName: {
                type: Type.STRING,
                description:
                  'run_simulator_holdout_step | experiment_a_signatures | experiment_b_inter_datasets | experiment_c_parameter_sweep | propose_experiment_config | evaluate_current_observation | none',
              },
              actionIdOverride: {
                type: Type.STRING,
                description: 'action_id optionnel du catalogue calibré',
              },
              expectedOutcome: { type: Type.STRING },
            },
            required: ['reasoning', 'actionType', 'toolName', 'expectedOutcome'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<PlannerDecision>;
    const actionType = parsed.actionType === 'FINISH' ? 'FINISH' : 'CALL_TOOL';
    const allowedTools = new Set([
      'propose_experiment_config',
      'run_simulator_holdout_step',
      'evaluate_current_observation',
      'experiment_a_signatures',
      'experiment_b_inter_datasets',
      'experiment_c_parameter_sweep',
      'none',
    ]);
    const toolName = allowedTools.has(parsed.toolName ?? '')
      ? (parsed.toolName as PlannerDecision['toolName'])
      : actionType === 'FINISH'
      ? 'none'
      : 'run_simulator_holdout_step';

    return {
      reasoning: parsed.reasoning || 'Décision planifiée par Gemini.',
      actionType,
      toolName,
      actionIdOverride: parsed.actionIdOverride,
      expectedOutcome: parsed.expectedOutcome || 'Réduction d’incertitude ΔH sur simulateur.',
    };
  }

  async consolidateLearning(input: {
    goal: string;
    decision: PlannerDecision;
    episode: EpisodicMemoryEntry;
  }): Promise<LearningConsolidation> {
    const ai = this.createClient();

    const response = await this.callWithBackoff(() =>
      ai.models.generateContent({
        model: this.modelName,
        contents: JSON.stringify({
          goal: input.goal,
          decision: input.decision,
          observedEpisode: input.episode,
        }),
        config: {
          systemInstruction:
            "Synthétise une règle opérationnelle concise et falsifiable pour la mémoire procédurale d'AETHER-Q à partir de l'épisode observé (ΔH, validation hold-out, récompense).",
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              lessonPattern: { type: Type.STRING },
              recommendation: { type: Type.STRING },
              confidenceDelta: { type: Type.NUMBER },
            },
            required: ['lessonPattern', 'recommendation', 'confidenceDelta'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<LearningConsolidation>;
    return {
      lessonPattern:
        parsed.lessonPattern || `${input.episode.regime}:${input.episode.actionId}`,
      recommendation:
        parsed.recommendation ||
        `Surveiller ΔH=${input.episode.informationGain.toFixed(3)} et hold-out=${input.episode.validationGain.toFixed(3)}.`,
      confidenceDelta: Number.isFinite(parsed.confidenceDelta)
        ? Number(parsed.confidenceDelta)
        : input.episode.rewardScore >= 0
        ? 0.08
        : -0.06,
    };
  }
}
