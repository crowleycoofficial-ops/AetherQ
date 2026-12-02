import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  buildNormalizedDataset,
  computeSha256Hex,
  evaluateAnalysisQualityGate,
  inspectUploadedBuffer,
} from './index';
import { analyzeNormalizedDataset } from '../utils/quantumMath';

function encodeUtf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function makeNpyFloat64(values: number[]): Uint8Array {
  const header = `{'descr': '<f8', 'fortran_order': False, 'shape': (${values.length},), }`;
  const padLen = 16 - ((10 + header.length + 1) % 16);
  const fullHeader = header + ' '.repeat(padLen === 16 ? 0 : padLen) + '\n';
  const hdrBytes = new TextEncoder().encode(fullHeader);
  const out = new Uint8Array(10 + hdrBytes.length + values.length * 8);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 0x01, 0x00], 0);
  const view = new DataView(out.buffer);
  view.setUint16(8, hdrBytes.length, true);
  out.set(hdrBytes, 10);
  const dataOff = 10 + hdrBytes.length;
  for (let i = 0; i < values.length; i++) {
    view.setFloat64(dataOff + i * 8, values[i], true);
  }
  return out;
}

function makeNpyPickleObject(): Uint8Array {
  const header = "{'descr': '|O', 'fortran_order': False, 'shape': (2,), }\n";
  const hdrBytes = new TextEncoder().encode(header);
  const out = new Uint8Array(10 + hdrBytes.length + 16);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 0x01, 0x00], 0);
  new DataView(out.buffer).setUint16(8, hdrBytes.length, true);
  out.set(hdrBytes, 10);
  return out;
}

// ============================================================================
// TEST 1 : NIST 2023 averaged_iq_sweep & séparation stricte simulation
// ============================================================================
test('AT-01: Jeu style NIST 2023 étiqueté averaged_iq_sweep (jamais raw) et simulation séparée', async () => {
  const lines = ['sweep_param,I_avg_V,Q_avg_V'];
  for (let i = 0; i < 60; i++) {
    lines.push(`${i * 0.1},${Math.cos(i * 0.15).toFixed(5)},${Math.sin(i * 0.15).toFixed(5)}`);
  }
  const bytes = encodeUtf8(lines.join('\n'));
  const preview = await inspectUploadedBuffer(bytes, 'nist_2023_heterodyne_sweep.csv');
  assert.equal(preview.error, undefined);

  // Vérifier que averaged_iq_sweep est conservé
  const dsExp = buildNormalizedDataset({
    preview,
    mapping: { time: 'sweep_param', I: 'I_avg_V', Q: 'Q_avg_V', shot_id: null, state: null, value: null },
    title: 'NIST 2023 Heterodyne Averaged IQ Sweep',
    sourceName: 'NIST mds2-2932',
    license: 'NIST Open Data',
    provenanceClass: 'experimental',
    signalKind: 'averaged_iq_sweep',
    timeUnit: 'unknown',
    amplitudeUnit: 'V',
  });
  assert.equal(dsExp.manifest.schema_version, 'aetherq.dataset.v1');
  assert.equal(dsExp.manifest.signal_kind, 'averaged_iq_sweep');
  assert.equal(dsExp.manifest.provenance_class, 'experimental');
  assert.notEqual(dsExp.qualityReport.overallStatus, 'FAIL');

  // Vérifier qu'étiqueter un jeu moyenné en raw_iq_waveform est refusé par G1_SCHEMA
  const dsBadRaw = buildNormalizedDataset({
    preview,
    mapping: { time: 'sweep_param', I: 'I_avg_V', Q: 'Q_avg_V', shot_id: null, state: null, value: null },
    title: 'NIST 2023 Heterodyne Averaged IQ Sweep',
    sourceName: 'NIST mds2-2932',
    provenanceClass: 'experimental',
    signalKind: 'raw_iq_waveform',
  });
  assert.equal(dsBadRaw.qualityReport.overallStatus, 'FAIL');
});

// ============================================================================
// TEST 2 : Inspection HDF5 (groupes, dimensions, attributs avant mapping)
// ============================================================================
test('AT-02: Inspection HDF5 via jsfive expose groupes, dimensions et attributs', async () => {
  const h5Path = path.resolve(process.cwd(), 'node_modules/jsfive/test/test.h5');
  assert.equal(fs.existsSync(h5Path), true, 'test.h5 de jsfive doit exister');
  const bytes = new Uint8Array(fs.readFileSync(h5Path));
  const preview = await inspectUploadedBuffer(bytes, 'test.h5');

  assert.equal(preview.format, 'HDF5');
  assert.ok(preview.containerItems.length > 0, 'Des groupes/datasets HDF5 doivent être listés');
  const datasets = preview.containerItems.filter((c) => c.kind === 'hdf5_dataset');
  assert.ok(datasets.length >= 1, 'Au moins un dataset HDF5 doit être détecté');
  assert.ok(Array.isArray(datasets[0].shape), 'Les dimensions (shape) doivent être exposées');

  // Sélectionner explicitement le premier dataset
  const selected = await inspectUploadedBuffer(bytes, 'test.h5', {
    selectedContainerItem: datasets[0].id,
  });
  assert.equal(selected.selectedContainerItem, datasets[0].id);
});

// ============================================================================
// TEST 3 : CSV IQ externe conserve ses colonnes originales I et Q
// ============================================================================
test('AT-03: Import CSV IQ externe avec colonnes I et Q préserve les valeurs originales', async () => {
  const rows = ['t_ns,I_ch,Q_ch'];
  for (let i = 0; i < 80; i++) {
    rows.push(`${i * 4},${(Math.sin(i * 0.2) * 0.8).toFixed(4)},${(Math.cos(i * 0.2) * 0.5).toFixed(4)}`);
  }
  const bytes = encodeUtf8(rows.join('\n'));
  const preview = await inspectUploadedBuffer(bytes, 'iq_trace.csv');
  const ds = buildNormalizedDataset({
    preview,
    mapping: { time: 't_ns', I: 'I_ch', Q: 'Q_ch', shot_id: null, state: null, value: null },
    title: 'Trace IQ Externe',
    sourceName: 'Test Lab',
    provenanceClass: 'experimental',
    signalKind: 'integrated_iq',
    timeUnit: 'ns',
    amplitudeUnit: 'V',
  });

  assert.equal(ds.rows.length, 80);
  assert.ok(Math.abs(ds.rows[1].I! - Math.sin(0.2) * 0.8) < 1e-3);
  assert.ok(Math.abs(ds.rows[1].Q! - Math.cos(0.2) * 0.5) < 1e-3);
  assert.ok(Math.abs(ds.rows[1].time_s! - 4e-9) < 1e-14);

  const sim = analyzeNormalizedDataset(ds);
  assert.equal(sim.hasExplicitIQ, true);
  assert.equal(sim.provenance, 'external_upload');
});

// ============================================================================
// TEST 4 : Jeu simulé porte provenance_class = 'simulation'
// ============================================================================
test('AT-04: Jeu simulé conserve provenance_class=simulation et ne se mélange pas avec expérimental', async () => {
  const vals = Array.from({ length: 100 }, (_, i) => Math.sin(i * 0.1).toFixed(5));
  const bytes = encodeUtf8(vals.join('\n'));
  const preview = await inspectUploadedBuffer(bytes, 'qubit_sim.txt');
  const ds = buildNormalizedDataset({
    preview,
    mapping: { time: null, I: null, Q: null, shot_id: null, state: null, value: 'value' },
    title: 'Simulation QuTiP Transmon',
    sourceName: 'Simulation locale',
    provenanceClass: 'simulation',
    signalKind: 'derived_series',
  });
  assert.equal(ds.manifest.provenance_class, 'simulation');
  assert.equal(ds.qualityReport.overallStatus, 'PASS');
});

// ============================================================================
// TEST 5 : Archive ZIP sans exécuter les notebooks / scripts inclus
// ============================================================================
test('AT-05: Archive ZIP liste les entrées, bloque .ipynb/.py et extrait sélectivement CSV', async () => {
  const zip = new JSZip();
  zip.file('analysis.ipynb', '{"cells": [{"source": ["import os; os.system(\\"rm -rf /\\")"]}]}');
  zip.file('plot_figures.py', 'raise RuntimeError("MUST NEVER EXECUTE")');
  const csvRows = ['idx,signal', ...Array.from({ length: 60 }, (_, i) => `${i},${Math.sin(i * 0.2)}`)];
  zip.file('data/trace.csv', csvRows.join('\n'));

  const zipBytes = await zip.generateAsync({ type: 'uint8array' });
  const initialPreview = await inspectUploadedBuffer(zipBytes, 'nist_bundle.zip');
  assert.equal(initialPreview.containerSelectionRequired, true);

  const blockedIpynb = initialPreview.containerItems.find((i) => i.id === 'analysis.ipynb');
  const blockedPy = initialPreview.containerItems.find((i) => i.id === 'plot_figures.py');
  assert.equal(blockedIpynb?.isScriptOrNotebook, true);
  assert.equal(blockedPy?.isScriptOrNotebook, true);

  // Tenter d'ouvrir directement le notebook doit être refusé
  const refusedPreview = await inspectUploadedBuffer(zipBytes, 'nist_bundle.zip', {
    selectedContainerItem: 'analysis.ipynb',
  });
  assert.ok(refusedPreview.error && refusedPreview.error.includes('Sécurité'));

  // Extraire sélectivement le CSV fonctionne
  const csvPreview = await inspectUploadedBuffer(zipBytes, 'nist_bundle.zip', {
    selectedContainerItem: 'data/trace.csv',
  });
  assert.equal(csvPreview.error, undefined);
  assert.equal(csvPreview.totalRowCount, 60);
});

// ============================================================================
// TEST 6 : Refuser série ambiguë multi-colonnes sans mapping explicite + bitstrings->IQ
// ============================================================================
test('AT-06: Refus mapping ambigu multi-colonnes et refus conversion bitstrings/counts -> I/Q', async () => {
  const csv = ['col_a,col_b,col_c', ...Array.from({ length: 50 }, (_, i) => `${i},${i * 0.1},${i * 0.2}`)].join('\n');
  const preview = await inspectUploadedBuffer(encodeUtf8(csv), 'ambiguous.csv');

  const unmapped = buildNormalizedDataset({
    preview,
    mapping: { time: null, I: null, Q: null, shot_id: null, state: null, value: null },
    title: 'Ambigu',
    sourceName: 'Test',
    provenanceClass: 'unknown',
    signalKind: 'unknown',
  });
  assert.equal(unmapped.qualityReport.overallStatus, 'FAIL');
  assert.ok(unmapped.qualityReport.blockingReasons.some((r) => r.includes('Mapping explicite requis')));

  const countsAsIq = buildNormalizedDataset({
    preview,
    mapping: { time: null, I: 'col_b', Q: 'col_c', shot_id: null, state: null, value: null },
    title: 'Shot counts illégalement mappés en IQ',
    sourceName: 'IBM Runtime',
    provenanceClass: 'experimental',
    signalKind: 'shot_counts',
  });
  assert.equal(countsAsIq.qualityReport.overallStatus, 'FAIL');
  assert.ok(countsAsIq.qualityReport.blockingReasons.some((r) => r.includes('Conversion interdite')));
});

// ============================================================================
// TEST 7 : SHA-256 stable et déterministe pour le même fichier
// ============================================================================
test('AT-07: Empreinte SHA-256 stable et identique sur fig4e.mat réel', async () => {
  const matPath = path.resolve(process.cwd(), 'data/raw/zenodo_15957274/fig4e.mat');
  assert.equal(fs.existsSync(matPath), true, 'fig4e.mat réel doit exister');
  const bytes = new Uint8Array(fs.readFileSync(matPath));

  const h1 = await computeSha256Hex(bytes);
  const h2 = await computeSha256Hex(bytes);
  assert.equal(h1, h2);
  assert.equal(h1, '8fb5bbf6fe6237f4c9ca96d502db56576b120e042ca8915de112be1eabfd8f06');
});

// ============================================================================
// TEST 8 : Mode aveugle masque les labels jusqu'au rapport scellé
// ============================================================================
test('AT-08: Mode aveugle masque titre, provenance et labels d’état au moteur mathématique', async () => {
  const matPath = path.resolve(process.cwd(), 'data/raw/zenodo_15957274/fig4e.mat');
  const bytes = new Uint8Array(fs.readFileSync(matPath));
  const preview = await inspectUploadedBuffer(bytes, 'fig4e.mat', {
    selectedContainerItem: '__STACK_IQ_STATES__',
  });
  assert.equal(preview.error, undefined);
  assert.ok(preview.totalRowCount > 10000);

  const ds = buildNormalizedDataset({
    preview,
    mapping: { time: null, I: 'I', Q: 'Q', shot_id: null, state: 'state_label', value: null },
    title: 'Zenodo 15957274 fig4e SECRET LABEL',
    sourceName: 'Zenodo',
    provenanceClass: 'experimental',
    signalKind: 'integrated_iq',
    blindTest: true,
  });

  const maskedTitle = 'Flux Aveugle [AQ-MASKED-01]';
  const blindResult = analyzeNormalizedDataset(ds, maskedTitle);
  assert.equal(blindResult.regimeLabel, maskedTitle);
  assert.ok(!blindResult.regimeLabel.includes('Zenodo'));
  assert.ok(!blindResult.regimeLabel.includes('SECRET'));
  assert.equal(blindResult.hasExplicitIQ, true);
});

// ============================================================================
// TEST 9 : Aucun verdict de non-localité à partir de H1, Koopman ou Lyapunov > 0
// ============================================================================
test('AT-09: Garde-fou épistémique G3 interdit tout verdict de non-localité spatiale', async () => {
  // Carte logistique chaotique (lambda > 0)
  const vals: number[] = [];
  let x = 0.31;
  for (let i = 0; i < 350; i++) {
    x = 3.92 * x * (1 - x);
    if (i >= 50) vals.push(x);
  }
  const preview = await inspectUploadedBuffer(encodeUtf8(vals.join('\n')), 'logistic.csv');
  const ds = buildNormalizedDataset({
    preview,
    mapping: { time: null, I: null, Q: null, shot_id: null, state: null, value: 'value' },
    title: 'Logistic Chaos Test',
    sourceName: 'Test',
    provenanceClass: 'simulation',
    signalKind: 'derived_series',
  });
  const res = analyzeNormalizedDataset(ds);
  const g3 = evaluateAnalysisQualityGate(res, ds.manifest);
  assert.equal(g3.status, 'PASS');
  assert.ok(
    !res.modelComparison.epistemicSummary.toLowerCase().includes('prouve une non-localité'),
    'Ne doit jamais prétendre prouver une non-localité'
  );
});

// ============================================================================
// TEST 10 : Zéro régression CSV/JSON/TXT + support XLSX, NPY/NPZ (blocage pickle) et MAT
// ============================================================================
test('AT-10: Zéro régression CSV/JSON/TXT et validation XLSX, NPY/NPZ (refus pickle) & MAT', async () => {
  // 1. JSON { metadata, data }
  const jsonPayload = JSON.stringify({
    metadata: { note: 'test' },
    data: Array.from({ length: 60 }, (_, i) => ({ t: i, val: Math.cos(i * 0.1) })),
  });
  const jsonPrev = await inspectUploadedBuffer(encodeUtf8(jsonPayload), 'series.json');
  assert.equal(jsonPrev.error, undefined);
  assert.equal(jsonPrev.totalRowCount, 60);

  // 2. TXT séparé par tabulations
  const txtPayload = ['idx\tx', ...Array.from({ length: 50 }, (_, i) => `${i}\t${(i * 0.05).toFixed(3)}`)].join('\n');
  const txtPrev = await inspectUploadedBuffer(encodeUtf8(txtPayload), 'series.txt');
  assert.equal(txtPrev.error, undefined);
  assert.equal(txtPrev.totalRowCount, 50);

  // 3. XLSX multi-feuilles
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.json_to_sheet(Array.from({ length: 45 }, (_, i) => ({ sample: i, amp: Math.sin(i * 0.2) })));
  const ws2 = XLSX.utils.json_to_sheet([{ note: 'readme' }]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Traces');
  XLSX.utils.book_append_sheet(wb, ws2, 'Metadata');
  const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  const xlsxMulti = await inspectUploadedBuffer(xlsxBytes, 'readout.xlsx');
  assert.equal(xlsxMulti.containerSelectionRequired, true);
  assert.equal(xlsxMulti.containerItems.length, 2);

  const xlsxSheet1 = await inspectUploadedBuffer(xlsxBytes, 'readout.xlsx', {
    selectedContainerItem: 'Traces',
  });
  assert.equal(xlsxSheet1.error, undefined);
  assert.equal(xlsxSheet1.totalRowCount, 45);

  // 4. NPY float64 & refus strict pickle |O
  const npyBytes = makeNpyFloat64(Array.from({ length: 55 }, (_, i) => Math.sin(i * 0.1)));
  const npyPrev = await inspectUploadedBuffer(npyBytes, 'signal.npy');
  assert.equal(npyPrev.error, undefined);
  assert.equal(npyPrev.totalRowCount, 55);

  const pickleNpy = makeNpyPickleObject();
  const picklePrev = await inspectUploadedBuffer(pickleNpy, 'unsafe.npy');
  assert.ok(picklePrev.error && picklePrev.error.includes('pickle'));
});
