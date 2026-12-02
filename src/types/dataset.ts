/**
 * Contrat de données normalisé AETHER-Q (aetherq.dataset.v1)
 * Définit la provenance stricte, le type de signal, le mapping explicite des canaux,
 * les portes de qualité (G0-G3), la bibliothèque de jeux de données et le mode aveugle.
 */

export type ProvenanceClass = 'experimental' | 'simulation' | 'derived' | 'unknown';

export type SignalKind =
  | 'raw_iq_waveform'
  | 'integrated_iq'
  | 'averaged_iq_sweep'
  | 'shot_counts'
  | 'bitstrings'
  | 'state_probabilities'
  | 'pulse_envelope'
  | 'derived_series'
  | 'unknown';

export type TimeUnit = 's' | 'ms' | 'us' | 'ns' | 'unknown';

export type AmplitudeUnit = 'V' | 'mV' | 'normalized' | 'unknown';

export type MeasurementLevel = 0 | 1 | 2 | null;

export type SupportedFormat =
  | 'CSV'
  | 'JSON'
  | 'TXT'
  | 'ZIP'
  | 'HDF5'
  | 'MAT'
  | 'XLSX'
  | 'NPY'
  | 'NPZ';

export interface ChannelMapping {
  time: string | null;
  I: string | null;
  Q: string | null;
  shot_id: string | null;
  state: string | null;
  value: string | null;
}

export interface DatasetManifest {
  schema_version: 'aetherq.dataset.v1';
  dataset_id: string;
  title: string;
  source_name: string;
  source_url: string;
  doi: string | null;
  citation: string | null;
  license: string | null;
  retrieved_at_utc: string;
  file_name: string;
  file_sha256: string;
  provenance_class: ProvenanceClass;
  signal_kind: SignalKind;
  device_platform: string | null;
  qubit_type: string | null;
  measurement_level: MeasurementLevel;
  sampling_rate_hz: number | null;
  time_unit: TimeUnit;
  amplitude_unit: AmplitudeUnit;
  channel_mapping: ChannelMapping;
  blind_test: boolean;
  preprocessing: string[];
  notes: string[];
}

export interface NormalizedRow {
  sample_index: number;
  time_s: number | null;
  I: number | null;
  Q: number | null;
  value: number | null;
  shot_id: string | number | null;
  state_label: string | number | null;
  sweep_id: string | number | null;
  metadata: Record<string, unknown>;
}

export type GateStatus = 'PASS' | 'WARN' | 'FAIL';

export interface QualityGateResult {
  gate: 'G0_PROVENANCE' | 'G1_SCHEMA' | 'G2_NUMERICAL' | 'G3_ANALYSIS';
  status: GateStatus;
  checks: {
    label: string;
    passed: boolean;
    detail: string;
  }[];
}

export interface QualityGateReport {
  overallStatus: GateStatus;
  gates: QualityGateResult[];
  blockingReasons: string[];
  warnings: string[];
}

export interface NormalizedDataset {
  manifest: DatasetManifest;
  rows: NormalizedRow[];
  qualityReport: QualityGateReport;
  excludedNonFiniteCount: number;
  excludedRowIndices: number[];
  timeMonotonic: boolean | null;
  timeGapsCount: number;
  duplicateTimestampsCount: number;
  adapterVersion: string;
}

export interface ContainerItemInfo {
  id: string;
  name: string;
  kind: 'zip_entry' | 'hdf5_dataset' | 'hdf5_group' | 'xlsx_sheet' | 'mat_variable' | 'npz_array';
  sizeBytes?: number;
  shape?: number[];
  dtype?: string;
  attributes?: Record<string, unknown>;
  isScriptOrNotebook?: boolean;
  blockedReason?: string;
  supportedFormat?: SupportedFormat | null;
}

export interface ParsedColumnInfo {
  name: string;
  inferredType: 'number' | 'string' | 'mixed';
  nonNullCount: number;
  finiteNumericCount: number;
  sampleValues: (string | number | null)[];
}

export interface ParsedTablePreview {
  format: SupportedFormat;
  fileName: string;
  fileSizeBytes: number;
  fileSha256: string;
  containerSelectionRequired: boolean;
  containerItems: ContainerItemInfo[];
  selectedContainerItem: string | null;
  columns: ParsedColumnInfo[];
  previewRows: Record<string, string | number | null>[];
  allRows: Record<string, string | number | null>[];
  totalRowCount: number;
  detectedDelimiter?: string;
  metadataHints: Record<string, unknown>;
  warnings: string[];
  error?: string;
}

export interface DataLibraryEntry {
  dataset_id: string;
  title: string;
  source_name: string;
  source_url: string;
  doi: string | null;
  citation: string | null;
  license: string | null;
  published_date: string;
  format: SupportedFormat;
  file_name: string;
  file_size_bytes: number | null;
  file_sha256: string | null;
  provenance_class: ProvenanceClass;
  signal_kind: SignalKind;
  device_platform: string | null;
  qubit_type: string | null;
  measurement_level: MeasurementLevel;
  time_unit: TimeUnit;
  amplitude_unit: AmplitudeUnit;
  sampling_rate_hz: number | null;
  limitations: string[];
  recommended_use: string[];
  isLocalCopy: boolean;
  isVerifiedRemoteFetch: boolean;
  localAssetUrl?: string;
  availabilityNote: string;
  defaultContainerItem?: string;
  defaultChannelMapping?: ChannelMapping;
  cachedNormalizedDataset?: NormalizedDataset;
}

export interface BlindSessionState {
  enabled: boolean;
  sealed: boolean;
  revealed: boolean;
  blindTokenId: string;
  maskedTitle: string;
  sealedAtUtc: string | null;
}
