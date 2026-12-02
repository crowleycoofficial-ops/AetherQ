/**
 * Validation statistique des règles d'apprentissage AETHER-Q.
 * Empêche la promotion d'une règle textuelle isolée ou non significative :
 * exige n >= 3 essais indépendants, gain moyen > 0.01, cohérence >= 66% et t >= 1.5.
 */

import type { EpisodicMemoryEntry, StatisticalRuleValidation } from './types';

export const RULE_VALIDATION_GATES = {
  MIN_TRIALS: 3,
  MIN_MEAN_REWARD: 0.01,
  MIN_CONSISTENCY_RATE: 0.66,
  MIN_T_STATISTIC: 1.5,
} as const;

export function evaluateRuleStatistically(
  matchingEpisodes: readonly EpisodicMemoryEntry[],
  proposedConfidence = 0.6
): { validation: StatisticalRuleValidation; calibratedConfidence: number } {
  const trials = matchingEpisodes.length;
  if (trials === 0) {
    return {
      validation: {
        trials: 0,
        meanReward: 0,
        meanInfoGain: 0,
        stdReward: 0,
        tStatistic: 0,
        consistencyRate: 0,
        status: 'rejected',
        reason: 'Aucun épisode observé (n=0 < 3 requis).',
      },
      calibratedConfidence: 0.2,
    };
  }

  const rewards = matchingEpisodes.map((e) => e.rewardScore);
  const infoGains = matchingEpisodes.map((e) => e.informationGain);

  const meanReward = rewards.reduce((acc, r) => acc + r, 0) / trials;
  const meanInfoGain = infoGains.reduce((acc, g) => acc + g, 0) / trials;

  const positiveCount = matchingEpisodes.filter(
    (e) => e.success && (e.rewardScore > 0 || e.informationGain > 0.015)
  ).length;
  const consistencyRate = positiveCount / trials;

  let stdReward = 0;
  if (trials > 1) {
    const variance =
      rewards.reduce((acc, r) => acc + (r - meanReward) ** 2, 0) / (trials - 1);
    stdReward = Math.sqrt(Math.max(0, variance));
  }

  let tStatistic = 0;
  if (trials >= 2) {
    if (stdReward < 1e-9) {
      tStatistic = meanReward > RULE_VALIDATION_GATES.MIN_MEAN_REWARD ? 99 : 0;
    } else {
      tStatistic = meanReward / (stdReward / Math.sqrt(trials));
    }
  }

  const failures: string[] = [];
  if (trials < RULE_VALIDATION_GATES.MIN_TRIALS) {
    failures.push(`n=${trials} < ${RULE_VALIDATION_GATES.MIN_TRIALS}`);
  }
  if (meanReward <= RULE_VALIDATION_GATES.MIN_MEAN_REWARD) {
    failures.push(`R_moy=${meanReward.toFixed(3)} <= ${RULE_VALIDATION_GATES.MIN_MEAN_REWARD}`);
  }
  if (consistencyRate < RULE_VALIDATION_GATES.MIN_CONSISTENCY_RATE) {
    failures.push(
      `cohérence=${(consistencyRate * 100).toFixed(1)}% < ${(
        RULE_VALIDATION_GATES.MIN_CONSISTENCY_RATE * 100
      ).toFixed(0)}%`
    );
  }
  if (tStatistic < RULE_VALIDATION_GATES.MIN_T_STATISTIC) {
    failures.push(`t=${tStatistic.toFixed(2)} < ${RULE_VALIDATION_GATES.MIN_T_STATISTIC}`);
  }

  const validated = failures.length === 0;
  const rawConfidence = validated
    ? Math.max(
        0.55,
        Math.min(0.96, 0.45 + consistencyRate * 0.3 + Math.min(0.21, tStatistic * 0.04))
      )
    : Math.min(0.35, Math.max(0.12, proposedConfidence * 0.45));

  const validation: StatisticalRuleValidation = {
    trials,
    meanReward: Number(meanReward.toFixed(4)),
    meanInfoGain: Number(meanInfoGain.toFixed(4)),
    stdReward: Number(stdReward.toFixed(4)),
    tStatistic: Number(tStatistic.toFixed(3)),
    consistencyRate: Number(consistencyRate.toFixed(4)),
    status: validated ? 'validated' : 'rejected',
    reason: validated
      ? `Validée statistiquement (n=${trials}, t=${tStatistic.toFixed(2)}, cohérence=${(
          consistencyRate * 100
        ).toFixed(0)}%, R_moy=${meanReward.toFixed(3)}).`
      : `Rejetée par seuil statistique : ${failures.join(' ; ')}.`,
  };

  return {
    validation,
    calibratedConfidence: Number(rawConfidence.toFixed(4)),
  };
}
