import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_AGENT_SCHEMA_VERSION,
  ActiveExperimentAgent,
  SIMULATOR_ACTION_CATALOG,
  evaluateAgentAgainstExternalSimulation,
  extractAgentObservationFromSimulation,
  normalisePosterior,
  runValidatedSimulatorProposal,
  shannonEntropyBits,
  type AgentQualityGates,
} from './activeExperimentAgent';
import { analyzeTimeSeriesBlind, generateSyntheticQPURawData } from '../utils/quantumMath';

const GATES_OK: AgentQualityGates = {
  G0_PROVENANCE: true,
  G1_SCHEMA: true,
  G2_NUMERICAL: true,
  G3_ANALYSIS: true,
};

test('AED-01: Bloque toute proposition si une porte qualité G0..G3 échoue', () => {
  const agent = new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG, ['M0', 'M1', 'M2'], {
    seed: 7,
  });
  assert.throws(
    () =>
      agent.selectAction(
        { M0: 0.4, M1: 0.35, M2: 0.25 },
        {
          dataQuality: 0.9,
          memoryIndex: 0.4,
          gates: { ...GATES_OK, G3_ANALYSIS: false },
        }
      ),
    /portes qualité non validées/
  );
});

test('AED-02: La proposition ne pilote aucun matériel et exige approbation humaine', () => {
  const agent = new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG, ['M0', 'M1', 'M2'], {
    seed: 7,
  });
  const proposal = agent.selectAction(
    { M0: 0.45, M1: 0.35, M2: 0.2 },
    { dataQuality: 0.9, memoryIndex: 0.4, gates: GATES_OK }
  );
  assert.equal(proposal.schema, ACTIVE_AGENT_SCHEMA_VERSION);
  assert.equal(proposal.requires_human_approval, true);
  assert.equal(proposal.dispatch_performed, false);
});

test('AED-03: Calcul exact du gain d’information, pénalité calibration et coût', () => {
  const agent = new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG, ['M0', 'M1', 'M2'], {
    seed: 7,
    epsilon: 0,
  });
  const proposal = agent.selectAction(
    { M0: 1 / 3, M1: 1 / 3, M2: 1 / 3 },
    { dataQuality: 0.85, memoryIndex: 0.5, gates: GATES_OK }
  );
  const report = agent.update(
    proposal,
    { M0: 0.05, M1: 0.05, M2: 0.9 },
    {
      dataQualityAfter: 0.95,
      memoryIndexAfter: 0.7,
      gatesAfter: GATES_OK,
      calibrationErrorBefore: 0.1,
      calibrationErrorAfter: 0.25,
      validationGain: 0.2,
    }
  );
  const pBefore = normalisePosterior({ M0: 1 / 3, M1: 1 / 3, M2: 1 / 3 }, ['M0', 'M1', 'M2']);
  const pAfter = normalisePosterior({ M0: 0.05, M1: 0.05, M2: 0.9 }, ['M0', 'M1', 'M2']);
  const expectedInfoGain =
    (shannonEntropyBits(pBefore) - shannonEntropyBits(pAfter)) / Math.log2(3);

  assert.ok(Math.abs(report.information_gain - expectedInfoGain) < 1e-5);
  assert.ok(Math.abs(report.calibration_worsening - 0.15) < 1e-5);
  assert.ok(report.q_new > 0);
  assert.equal(agent.steps, 1);
});

test('AED-04: Refuse la mise à jour Q sur observation invalide ou schéma incompatible', () => {
  const agent = new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG);
  const proposal = agent.selectAction(
    { M0: 0.5, M1: 0.3, M2: 0.2 },
    { dataQuality: 0.9, memoryIndex: 0.4, gates: GATES_OK }
  );
  assert.throws(
    () =>
      agent.update(
        proposal,
        { M0: 0.1, M1: 0.1, M2: 0.8 },
        {
          dataQualityAfter: 0.9,
          memoryIndexAfter: 0.4,
          gatesAfter: GATES_OK,
          validObservation: false,
        }
      ),
    /Observation invalide/
  );
});

test('AED-05: Boucle complète sur simulateur validé + holdout + sérialisation + comparaison externe', () => {
  const agent = new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG, ['M0', 'M1', 'M2'], {
    seed: 13,
  });
  let currentSim = generateSyntheticQPURawData('hidden_chaotic_attractor', 600, 0.2, 1);

  for (let i = 0; i < 3; i++) {
    const obs = extractAgentObservationFromSimulation(currentSim);
    const proposal = agent.selectAction(obs.posterior, {
      dataQuality: obs.dataQuality,
      memoryIndex: obs.memoryIndex,
      gates: obs.gates,
    });
    const outcome = runValidatedSimulatorProposal(agent, proposal, obs, 100 + i * 17);
    assert.equal(outcome.proposal.dispatch_performed, false);
    assert.ok(Number.isFinite(outcome.validationGain));
    currentSim = outcome.simulation;
  }

  const snapshot = agent.exportSnapshot();
  const restored = ActiveExperimentAgent.fromSnapshot(snapshot);
  assert.equal(restored.steps, 3);
  assert.deepEqual(restored.qValues, agent.qValues);

  // Comparaison à une série externe indépendante
  const extSeries = Array.from({ length: 240 }, (_, k) => Math.sin(k * 0.27));
  const extSim = analyzeTimeSeriesBlind(extSeries, 'external_upload', 'Externe Test');
  const evalExt = evaluateAgentAgainstExternalSimulation(restored, extSim, 'Externe Test');
  assert.equal(evalExt.recommendedAction.dispatch_performed, false);
  assert.equal(evalExt.recommendedAction.requires_human_approval, true);
  assert.ok(evalExt.klDivergenceBits >= 0);
});
