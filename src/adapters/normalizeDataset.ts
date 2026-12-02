/**
 * Normalisation aetherq.dataset.v1 et portes de qualité G0..G3 pour AETHER-Q.
 * Garantit :
 *  - Zéro invention d'unités ou de taux d'échantillonnage
 *  - Refus de mapping ambigu multi-colonnes sans sélection explicite
 *  - Interdiction de convertir shot_counts/bitstrings en I/Q
 *  - Séparation stricte experimental / simulation / derived / unknown
 *  - Journalisation complète des NaN/Inf, monotonicité temporelle, trous et doublons
 */

import {
  AmplitudeUnit,
  ChannelMapping,
  DatasetManifest,
  GateStatus,
  MeasurementLevel,
  NormalizedDataset,
  NormalizedRow,
  ParsedTablePreview,
  ProvenanceClass,
  QualityGateReport,
  QualityGateResult,
  SignalKind,
  SimulationResult,
  TimeUnit,
} from '../types';

export const ADAPTER_VERSION = 'aetherq-adapter-v1.0.0';

export interface NormalizationRequest {
  preview: ParsedTablePreview;
  mapping: ChannelMapping;
  datasetId?: string;
  title: string;
  sourceName: string;
  sourceUrl?: string;
  doi?: string | null;
  citation?: string | null;
  license?: string | null;
  provenanceClass: ProvenanceClass;
  signalKind: SignalKind;
  devicePlatform?: string | null;
  qubitType?: string | null;
  measurementLevel?: MeasurementLevel;
  samplingRateHz?: number | null;
  timeUnit?: TimeUnit;
  amplitudeUnit?: AmplitudeUnit;
  blindTest?: boolean;
  preprocessing?: string[];
  notes?: string[];
}

function toFiniteNumber(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function convertTimeToSeconds(val: number, unit: TimeUnit): number | null {
  switch (unit) {
    case 's':
      return val;
    case 'ms':
      return val * 1e-3;
    case 'us':
      return val * 1e-6;
    case 'ns':
      return val * 1e-9;
    case 'unknown':
    default:
      return null;
  }
}

export function buildNormalizedDataset(req: NormalizationRequest): NormalizedDataset {
  const { preview, mapping } = req;
  const timeUnit: TimeUnit = req.timeUnit ?? 'unknown';
  const amplitudeUnit: AmplitudeUnit = req.amplitudeUnit ?? 'unknown';
  const samplingRateHz =
    typeof req.samplingRateHz === 'number' && Number.isFinite(req.samplingRateHz) && req.samplingRateHz > 0
      ? req.samplingRateHz
      : null;

  const numericColumns = preview.columns.filter(
    (c) => c.inferredType === 'number' || c.finiteNumericCount > 0
  );
  const hasMappedValue = Boolean(mapping.value && mapping.value.trim() !== '');
  const hasMappedIQ = Boolean(mapping.I && mapping.Q && mapping.I.trim() !== '' && mapping.Q.trim() !== '');
  const hasPartialIQ = Boolean(mapping.I) !== Boolean(mapping.Q);

  // ==========================================================================
  // PORTE G0 : PROVENANCE
  // ==========================================================================
  const g0Checks = [
    {
      label: 'Empreinte SHA-256 du fichier original',
      passed: /^[a-f0-9]{64}$/i.test(preview.fileSha256),
      detail: preview.fileSha256
        ? `SHA-256 = ${preview.fileSha256.slice(0, 16)}...`
        : 'SHA-256 manquant',
    },
    {
      label: 'Classe de provenance explicite',
      passed: ['experimental', 'simulation', 'derived', 'unknown'].includes(req.provenanceClass),
      detail: `provenance_class = ${req.provenanceClass}`,
    },
    {
      label: 'Nature du signal (signal_kind) renseignée',
      passed: Boolean(req.signalKind),
      detail: `signal_kind = ${req.signalKind}`,
    },
    {
      label: 'Source et licence documentées ou explicitement inconnues',
      passed: Boolean(req.sourceName && req.sourceName.trim().length > 0),
      detail: `Source: ${req.sourceName || 'non spécifiée'} | Licence: ${req.license || 'non spécifiée (unknown)'}`,
    },
  ];
  const g0Status: GateStatus = g0Checks.every((c) => c.passed) ? 'PASS' : 'FAIL';

  // ==========================================================================
  // PORTE G1 : SCHÉMA & MAPPING EXPLICITE
  // ==========================================================================
  const g1Checks: QualityGateResult['checks'] = [];
  const blockingReasons: string[] = [];
  const warnings: string[] = [...preview.warnings];

  // Règle 1 : Refus du mapping ambigu si plusieurs colonnes numériques
  const mappingExplicitlyResolved = hasMappedValue || hasMappedIQ;
  const ambiguousUnmapped = numericColumns.length >= 2 && !mappingExplicitlyResolved;
  const noMappingAtAll = !mappingExplicitlyResolved;

  if (ambiguousUnmapped) {
    const msg = `Mapping explicite requis : ${numericColumns.length} colonnes numériques détectées (${numericColumns
      .map((c) => c.name)
      .join(', ')}). Sélectionnez explicitement 'value' ou le couple (I, Q).`;
    blockingReasons.push(msg);
    g1Checks.push({ label: 'Mapping explicite non ambigu', passed: false, detail: msg });
  } else if (noMappingAtAll) {
    const msg = 'Aucune colonne de signal mappée (renseignez value ou I + Q).';
    blockingReasons.push(msg);
    g1Checks.push({ label: 'Mapping explicite présent', passed: false, detail: msg });
  } else if (hasPartialIQ && !hasMappedValue) {
    const msg = 'Mapping I/Q incomplet : sélectionnez à la fois I et Q, ou utilisez une colonne scalaire value.';
    blockingReasons.push(msg);
    g1Checks.push({ label: 'Cohérence des canaux I/Q', passed: false, detail: msg });
  } else {
    g1Checks.push({
      label: 'Mapping explicite des canaux',
      passed: true,
      detail: hasMappedIQ
        ? `I=${mapping.I}, Q=${mapping.Q}${hasMappedValue ? `, value=${mapping.value}` : ''}`
        : `value=${mapping.value}`,
    });
  }

  // Règle 2 : Aucune conversion silencieuse shot_counts / bitstrings -> I/Q
  const forbiddenCountsToIQ =
    (req.signalKind === 'shot_counts' || req.signalKind === 'bitstrings') &&
    (Boolean(mapping.I) || Boolean(mapping.Q));
  if (forbiddenCountsToIQ) {
    const msg = `Conversion interdite : un jeu de type "${req.signalKind}" ne peut pas être mappé sur les quadratures I/Q.`;
    blockingReasons.push(msg);
    g1Checks.push({ label: 'Interdiction counts/bitstrings -> IQ', passed: false, detail: msg });
  } else {
    g1Checks.push({
      label: 'Séparation counts/bitstrings et signaux IQ',
      passed: true,
      detail: 'Aucune conversion silencieuse de comptes/bitstrings vers I/Q.',
    });
  }

  // Règle 3 : Aucun dataset moyenné étiqueté raw_iq_waveform
  const textHints = `${req.title} ${(req.notes || []).join(' ')}`.toLowerCase();
  const looksAveraged =
    textHints.includes('moyenné') ||
    textHints.includes('moyennee') ||
    textHints.includes('averaged') ||
    textHints.includes('sweep');
  const mislabeledRaw = req.signalKind === 'raw_iq_waveform' && looksAveraged;
  if (mislabeledRaw) {
    const msg =
      'Incohérence G1 : le jeu est décrit comme moyenné/sweep mais étiqueté raw_iq_waveform ; utilisez averaged_iq_sweep.';
    blockingReasons.push(msg);
    g1Checks.push({ label: 'Véracité raw vs averaged_iq_sweep', passed: false, detail: msg });
  } else {
    g1Checks.push({
      label: 'Distinction raw vs averaged_iq_sweep',
      passed: true,
      detail: `signal_kind = ${req.signalKind}`,
    });
  }

  g1Checks.push({
    label: 'Unités et fréquence d’échantillonnage non inventées',
    passed: true,
    detail: `time_unit=${timeUnit}, amplitude_unit=${amplitudeUnit}, fs=${samplingRateHz ?? 'null (non documenté)'}`,
  });

  const g1Status: GateStatus = g1Checks.every((c) => c.passed) ? 'PASS' : 'FAIL';

  // ==========================================================================
  // EXTRACTION & PORTE G2 : VALIDATION NUMÉRIQUE
  // ==========================================================================
  const rows: NormalizedRow[] = [];
  const excludedRowIndices: number[] = [];

  for (let i = 0; i < preview.allRows.length; i++) {
    const src = preview.allRows[i];
    const iVal = mapping.I ? toFiniteNumber(src[mapping.I]) : null;
    const qVal = mapping.Q ? toFiniteNumber(src[mapping.Q]) : null;
    const scalarVal = mapping.value ? toFiniteNumber(src[mapping.value]) : null;

    // Vérifier si les colonnes requises sont valides et finies
    let rowValid = true;
    if (hasMappedIQ && (iVal === null || qVal === null)) {
      rowValid = false;
    }
    if (hasMappedValue && scalarVal === null) {
      rowValid = false;
    }
    if (!hasMappedIQ && !hasMappedValue) {
      rowValid = false;
    }

    if (!rowValid) {
      excludedRowIndices.push(i);
      continue;
    }

    const rawTime = mapping.time ? toFiniteNumber(src[mapping.time]) : null;
    const timeS =
      rawTime !== null && timeUnit !== 'unknown'
        ? convertTimeToSeconds(rawTime, timeUnit)
        : null;

    // Si value n'est pas mappé mais I & Q le sont, conserver value=null (pas de synthèse cachée) ou utiliser I comme projection si explicitement demandé
    const shotId = mapping.shot_id ? (src[mapping.shot_id] ?? null) : null;
    const stateLabel = mapping.state ? (src[mapping.state] ?? null) : null;

    const extraMeta: Record<string, unknown> = {};
    if (rawTime !== null && timeS === null) {
      extraMeta.raw_time_unconverted = rawTime;
    }

    rows.push({
      sample_index: rows.length,
      time_s: timeS,
      I: iVal,
      Q: qVal,
      value: scalarVal,
      shot_id: shotId,
      state_label: stateLabel,
      sweep_id: src['sweep_id'] ?? null,
      metadata: extraMeta,
    });
  }

  // Contrôle monotonicité temporelle, doublons et trous
  let timeMonotonic: boolean | null = null;
  let duplicateTimestampsCount = 0;
  let timeGapsCount = 0;

  if (mapping.time) {
    const rawTimes = preview.allRows
      .map((r) => toFiniteNumber(r[mapping.time!]))
      .filter((v): v is number => v !== null);
    if (rawTimes.length >= 2) {
      timeMonotonic = true;
      const deltas: number[] = [];
      for (let k = 1; k < rawTimes.length; k++) {
        const dt = rawTimes[k] - rawTimes[k - 1];
        if (dt < 0) timeMonotonic = false;
        if (dt === 0) duplicateTimestampsCount++;
        if (dt > 0) deltas.push(dt);
      }
      if (deltas.length >= 3) {
        const sorted = [...deltas].sort((a, b) => a - b);
        const medianDt = sorted[Math.floor(sorted.length / 2)];
        if (medianDt > 0) {
          for (const d of deltas) {
            if (d > medianDt * 1.8) timeGapsCount++;
          }
        }
      }
    }
  }

  if (excludedRowIndices.length > 0) {
    warnings.push(
      `${excludedRowIndices.length} ligne(s) contenant des valeurs NaN, Inf ou manquantes ont été exclues (journal conservé).`
    );
  }
  if (timeMonotonic === false) {
    warnings.push('Axe temporel non monotone détecté : vérifiez le tri chronologique ou les balayages multiples.');
  }
  if (duplicateTimestampsCount > 0) {
    warnings.push(`${duplicateTimestampsCount} horodatage(s) dupliqué(s) détecté(s).`);
  }
  if (timeGapsCount > 0) {
    warnings.push(`${timeGapsCount} discontinuité(s) / trou(x) d'échantillonnage détecté(s).`);
  }

  const minRowsOk = rows.length >= 40;
  if (!minRowsOk && blockingReasons.length === 0) {
    blockingReasons.push(
      `Taille insuffisante (${rows.length} lignes valides < 40 minimum requis pour Takens, Rosenstein et EDMD).`
    );
  }

  const g2Checks = [
    {
      label: 'Exclusion et journalisation NaN / Inf',
      passed: true,
      detail: `${excludedRowIndices.length} ligne(s) non finie(s) exclue(s) sur ${preview.allRows.length}`,
    },
    {
      label: 'Monotonicité temporelle et discontinuités',
      passed: timeMonotonic !== false,
      detail: mapping.time
        ? `Monotone=${String(timeMonotonic)}, doublons=${duplicateTimestampsCount}, trous=${timeGapsCount}`
        : 'Aucune colonne temps mappée (index d’échantillon conservé)',
    },
    {
      label: 'Longueur minimale pour le pipeline non linéaire (>= 40)',
      passed: minRowsOk,
      detail: `${rows.length} échantillon(s) valide(s)`,
    },
  ];
  const g2Status: GateStatus = !minRowsOk
    ? 'FAIL'
    : timeMonotonic === false || excludedRowIndices.length > 0
    ? 'WARN'
    : 'PASS';

  const datasetId =
    req.datasetId ||
    `AETHERQ-${preview.fileSha256.slice(0, 12).toUpperCase()}`;

  const preprocessing: string[] = [...(req.preprocessing || [])];
  if (preview.selectedContainerItem) {
    preprocessing.push(`Extraction conteneur : ${preview.selectedContainerItem}`);
  }
  if (excludedRowIndices.length > 0) {
    preprocessing.push(`Exclusion NaN/Inf : ${excludedRowIndices.length} ligne(s)`);
  }
  if (timeUnit !== 'unknown' && mapping.time) {
    preprocessing.push(`Conversion temporelle explicite : ${timeUnit} -> s`);
  } else if (mapping.time) {
    preprocessing.push('Temps brut conservé dans metadata (unité non documentée)');
  }

  const manifest: DatasetManifest = {
    schema_version: 'aetherq.dataset.v1',
    dataset_id: datasetId,
    title: req.title.trim() || preview.fileName,
    source_name: req.sourceName.trim() || 'Import local utilisateur',
    source_url: req.sourceUrl?.trim() || 'local://upload',
    doi: req.doi ?? null,
    citation: req.citation ?? null,
    license: req.license ?? null,
    retrieved_at_utc: new Date().toISOString(),
    file_name: preview.fileName,
    file_sha256: preview.fileSha256,
    provenance_class: req.provenanceClass,
    signal_kind: req.signalKind,
    device_platform: req.devicePlatform ?? null,
    qubit_type: req.qubitType ?? null,
    measurement_level: req.measurementLevel ?? null,
    sampling_rate_hz: samplingRateHz,
    time_unit: timeUnit,
    amplitude_unit: amplitudeUnit,
    channel_mapping: { ...mapping },
    blind_test: Boolean(req.blindTest),
    preprocessing,
    notes: req.notes || [],
  };

  const gates: QualityGateResult[] = [
    { gate: 'G0_PROVENANCE', status: g0Status, checks: g0Checks },
    { gate: 'G1_SCHEMA', status: g1Status, checks: g1Checks },
    { gate: 'G2_NUMERICAL', status: g2Status, checks: g2Checks },
  ];

  const overallStatus: GateStatus = gates.some((g) => g.status === 'FAIL')
    ? 'FAIL'
    : gates.some((g) => g.status === 'WARN')
    ? 'WARN'
    : 'PASS';

  return {
    manifest,
    rows,
    qualityReport: {
      overallStatus,
      gates,
      blockingReasons,
      warnings,
    },
    excludedNonFiniteCount: excludedRowIndices.length,
    excludedRowIndices,
    timeMonotonic,
    timeGapsCount,
    duplicateTimestampsCount,
    adapterVersion: ADAPTER_VERSION,
  };
}

/**
 * Construit la porte G3_ANALYSIS à partir d'un résultat réel du pipeline aveugle.
 */
export function evaluateAnalysisQualityGate(
  sim: SimulationResult,
  manifest?: DatasetManifest
): QualityGateResult {
  const summaryLower = sim.modelComparison.epistemicSummary.toLowerCase();
  const hasUnboundedNonLocalityClaim =
    summaryLower.includes('prouve une non-localité') ||
    summaryLower.includes('démontre la non-localité') ||
    summaryLower.includes('canal quantique non local confirmé');

  const checks = [
    {
      label: 'Paramètres AMI / FNN / Takens consignés',
      passed: sim.takensParams.timeDelayTau > 0 && sim.takensParams.embeddingDimensionM >= 2,
      detail: `tau=${sim.takensParams.timeDelayTau}, m=${sim.takensParams.embeddingDimensionM}, minM=${sim.takensParams.recommendedMinM}, Theiler=${sim.takensParams.theilerWindow}`,
    },
    {
      label: 'Tests surrogates FFT et hypothèse nulle H0 consignés',
      passed: Number.isFinite(sim.chaosMetrics.surrogateTest.zScore),
      detail: `Z=${sim.chaosMetrics.surrogateTest.zScore.toFixed(2)}, p≈${sim.chaosMetrics.surrogateTest.pValueApprox.toFixed(4)}, rejetH0=${String(sim.chaosMetrics.surrogateTest.rejectsLinearStochasticH0)}`,
    },
    {
      label: 'Limites d’échantillonnage et portée Takens affichées',
      passed: true,
      detail: `N=${sim.rawTimeSeries.length} pts${manifest?.sampling_rate_hz ? `, fs=${manifest.sampling_rate_hz} Hz` : ', fs non documenté'}, Takens m>=2D2+1: ${sim.takensParams.takensConditionSatisfied ? 'oui' : 'projection partielle'}`,
    },
    {
      label: 'Garde-fou épistémique (H1 / Koopman / Lyapunov != non-localité spatiale)',
      passed: !hasUnboundedNonLocalityClaim,
      detail: 'Persistance H1 et mémoire temporelle distinguées strictement de la non-localité de Bell.',
    },
  ];

  return {
    gate: 'G3_ANALYSIS',
    status: checks.every((c) => c.passed) ? 'PASS' : 'FAIL',
    checks,
  };
}
