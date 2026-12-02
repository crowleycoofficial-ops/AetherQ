import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  FileArchive,
  FileSpreadsheet,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  AmplitudeUnit,
  ChannelMapping,
  NormalizedDataset,
  ParsedTablePreview,
  ProvenanceClass,
  SignalKind,
  SupportedFormat,
  TimeUnit,
} from '../types';
import {
  buildNormalizedDataset,
  inspectBytesByFormat,
  inspectUploadedBuffer,
} from '../adapters';

export interface PreloadedImportPayload {
  fileName: string;
  bytes: Uint8Array;
  sha256?: string;
  title?: string;
  sourceName?: string;
  sourceUrl?: string;
  doi?: string | null;
  citation?: string | null;
  license?: string | null;
  provenanceClass?: ProvenanceClass;
  signalKind?: SignalKind;
  devicePlatform?: string | null;
  qubitType?: string | null;
  timeUnit?: TimeUnit;
  amplitudeUnit?: AmplitudeUnit;
  samplingRateHz?: number | null;
  defaultContainerItem?: string;
  defaultChannelMapping?: ChannelMapping;
  defaultBlindTest?: boolean;
  notes?: string[];
}

interface BlindImportModalProps {
  isOpen: boolean;
  preloadedPayload: PreloadedImportPayload | null;
  onClose: () => void;
  onCompleteAnalysis: (dataset: NormalizedDataset, saveToLibrary: boolean) => void;
}

const EMPTY_MAPPING: ChannelMapping = {
  time: null,
  I: null,
  Q: null,
  shot_id: null,
  state: null,
  value: null,
};

export const BlindImportModal: React.FC<BlindImportModalProps> = ({
  isOpen,
  preloadedPayload,
  onClose,
  onCompleteAnalysis,
}) => {
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [parseProgressText, setParseProgressText] = useState<string>('');
  const abortFlagRef = useRef<boolean>(false);

  // État brut du fichier ou texte collé
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [rawFileName, setRawFileName] = useState<string>('serie_externe.csv');
  const [pasteText, setPasteText] = useState<string>('');
  const [delimiterOverride, setDelimiterOverride] = useState<string>('auto');

  // Aperçu parsé
  const [preview, setPreview] = useState<ParsedTablePreview | null>(null);

  // Métadonnées & mapping explicites (jamais devinés)
  const [title, setTitle] = useState<string>('Jeu Externe Aveugle');
  const [sourceName, setSourceName] = useState<string>('Import manuel utilisateur');
  const [sourceUrl, setSourceUrl] = useState<string>('local://upload');
  const [doi, setDoi] = useState<string>('');
  const [citation, setCitation] = useState<string>('');
  const [license, setLicense] = useState<string>('');
  const [provenanceClass, setProvenanceClass] = useState<ProvenanceClass>('unknown');
  const [signalKind, setSignalKind] = useState<SignalKind>('unknown');
  const [timeUnit, setTimeUnit] = useState<TimeUnit>('unknown');
  const [amplitudeUnit, setAmplitudeUnit] = useState<AmplitudeUnit>('unknown');
  const [samplingRateInput, setSamplingRateInput] = useState<string>('');
  const [mapping, setMapping] = useState<ChannelMapping>(EMPTY_MAPPING);
  const [blindTest, setBlindTest] = useState<boolean>(true);
  const [saveToLibrary, setSaveToLibrary] = useState<boolean>(true);
  const [notes, setNotes] = useState<string[]>([]);

  // Initialiser lorsque préchargé depuis la Bibliothèque
  useEffect(() => {
    if (!isOpen) return;
    if (!preloadedPayload) return;

    abortFlagRef.current = false;
    setInputMode('file');
    setRawBytes(preloadedPayload.bytes);
    setRawFileName(preloadedPayload.fileName);
    setTitle(preloadedPayload.title || preloadedPayload.fileName);
    setSourceName(preloadedPayload.sourceName || 'Bibliothèque AETHER-Q');
    setSourceUrl(preloadedPayload.sourceUrl || 'local://library');
    setDoi(preloadedPayload.doi || '');
    setCitation(preloadedPayload.citation || '');
    setLicense(preloadedPayload.license || '');
    setProvenanceClass(preloadedPayload.provenanceClass || 'unknown');
    setSignalKind(preloadedPayload.signalKind || 'unknown');
    setTimeUnit(preloadedPayload.timeUnit || 'unknown');
    setAmplitudeUnit(preloadedPayload.amplitudeUnit || 'unknown');
    setSamplingRateInput(
      preloadedPayload.samplingRateHz ? String(preloadedPayload.samplingRateHz) : ''
    );
    setBlindTest(preloadedPayload.defaultBlindTest ?? true);
    setNotes(preloadedPayload.notes || []);

    const runInspect = async () => {
      setIsParsing(true);
      setParseProgressText(`Inspection ${preloadedPayload.fileName}...`);
      const res = preloadedPayload.sha256
        ? await inspectBytesByFormat(
            preloadedPayload.bytes,
            preloadedPayload.fileName,
            preloadedPayload.sha256,
            undefined,
            { selectedContainerItem: preloadedPayload.defaultContainerItem }
          )
        : await inspectUploadedBuffer(preloadedPayload.bytes, preloadedPayload.fileName, {
            selectedContainerItem: preloadedPayload.defaultContainerItem,
          });
      if (abortFlagRef.current) return;
      setPreview(res);
      setIsParsing(false);
      setParseProgressText('');
      if (preloadedPayload.defaultChannelMapping) {
        setMapping(preloadedPayload.defaultChannelMapping);
      } else {
        autoProposeSingleColumnOnly(res);
      }
    };
    void runInspect();
  }, [isOpen, preloadedPayload]);

  const autoProposeSingleColumnOnly = (res: ParsedTablePreview) => {
    const numCols = res.columns.filter(
      (c) => c.inferredType === 'number' || c.finiteNumericCount > 0
    );
    // N'auto-sélectionner que s'il y a une unique colonne numérique non ambiguë !
    if (numCols.length === 1) {
      setMapping({ ...EMPTY_MAPPING, value: numCols[0].name });
    } else {
      setMapping(EMPTY_MAPPING);
    }
  };

  const inspectFileBytes = async (
    bytes: Uint8Array,
    fileName: string,
    selectedContainerItem?: string,
    formatOverride?: SupportedFormat
  ) => {
    abortFlagRef.current = false;
    setIsParsing(true);
    setParseProgressText(
      `Calcul SHA-256 et inspection de ${fileName} (${(bytes.byteLength / 1024).toFixed(1)} Ko)...`
    );
    const res = await inspectUploadedBuffer(bytes, fileName, {
      selectedContainerItem,
      formatOverride,
      delimiterOverride,
    });
    if (abortFlagRef.current) return;
    setPreview(res);
    setIsParsing(false);
    setParseProgressText('');
    autoProposeSingleColumnOnly(res);
  };

  const handleFileSelected = async (file: File) => {
    setRawFileName(file.name);
    setTitle(file.name);
    setSourceName('Import fichier local');
    setSourceUrl('local://upload');
    setProvenanceClass('unknown');
    setSignalKind('unknown');
    setTimeUnit('unknown');
    setAmplitudeUnit('unknown');
    setSamplingRateInput('');
    setNotes([]);

    // Garde RAM pour très grosses archives (> 250 Mo)
    if (file.size > 250 * 1024 * 1024) {
      setPreview({
        format: 'ZIP',
        fileName: file.name,
        fileSizeBytes: file.size,
        fileSha256: 'non_calcule_archive_volumineuse',
        containerSelectionRequired: true,
        containerItems: [],
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: {},
        warnings: [],
        error: `Fichier trop volumineux pour le navigateur (${(file.size / (1024 * 1024)).toFixed(
          1
        )} Mo > 250 Mo). Extrayez sélectivement un fichier cible hors ligne avant import.`,
      });
      return;
    }

    setIsParsing(true);
    setParseProgressText(`Lecture binaire de ${file.name}...`);
    const buf = new Uint8Array(await file.arrayBuffer());
    if (abortFlagRef.current) return;
    setRawBytes(buf);
    await inspectFileBytes(buf, file.name);
  };

  const handleInspectPaste = async () => {
    const encoded = new TextEncoder().encode(pasteText);
    const trimmed = pasteText.trim();
    const guessedExt = trimmed.startsWith('[') || trimmed.startsWith('{') ? 'serie_collee.json' : 'serie_collee.csv';
    setRawBytes(encoded);
    setRawFileName(guessedExt);
    await inspectFileBytes(encoded, guessedExt);
  };

  const handleLoadBlindSamplePreset = async (kind: 'henon' | 'ar1') => {
    setInputMode('paste');
    if (kind === 'henon') {
      const vals: number[] = [];
      let x = 0.1;
      let y = 0.1;
      for (let i = 0; i < 450; i++) {
        const xn = 1 - 1.4 * x * x + y;
        const yn = 0.3 * x;
        x = xn;
        y = yn;
        if (i >= 50) vals.push(Number(x.toFixed(5)));
      }
      const txt = vals.join(', ');
      setTitle('Échantillon Externe Mystère #A (400 pts)');
      setProvenanceClass('simulation');
      setSignalKind('derived_series');
      setPasteText(txt);
      const bytes = new TextEncoder().encode(txt);
      setRawBytes(bytes);
      setRawFileName('mystere_a.csv');
      await inspectFileBytes(bytes, 'mystere_a.csv');
    } else {
      const vals: number[] = [];
      let x = 0;
      let s = 4242;
      const rand = () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
      };
      for (let i = 0; i < 420; i++) {
        const u1 = Math.max(1e-9, rand());
        const u2 = rand();
        const eps = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        x = 0.82 * x + 0.55 * eps;
        if (i >= 20) vals.push(Number(x.toFixed(5)));
      }
      const txt = vals.join(', ');
      setTitle('Échantillon Externe Mystère #B (400 pts)');
      setProvenanceClass('simulation');
      setSignalKind('derived_series');
      setPasteText(txt);
      const bytes = new TextEncoder().encode(txt);
      setRawBytes(bytes);
      setRawFileName('mystere_b.csv');
      await inspectFileBytes(bytes, 'mystere_b.csv');
    }
  };

  // Évaluation en direct des portes G0 / G1 / G2
  const candidateDataset = useMemo<NormalizedDataset | null>(() => {
    if (!preview || preview.error || preview.containerSelectionRequired || preview.allRows.length === 0) {
      return null;
    }
    const parsedFs = samplingRateInput.trim() ? Number(samplingRateInput.trim()) : null;
    return buildNormalizedDataset({
      preview,
      mapping,
      title,
      sourceName,
      sourceUrl,
      doi: doi.trim() || null,
      citation: citation.trim() || null,
      license: license.trim() || null,
      provenanceClass,
      signalKind,
      samplingRateHz: parsedFs && Number.isFinite(parsedFs) && parsedFs > 0 ? parsedFs : null,
      timeUnit,
      amplitudeUnit,
      blindTest,
      notes,
    });
  }, [
    preview,
    mapping,
    title,
    sourceName,
    sourceUrl,
    doi,
    citation,
    license,
    provenanceClass,
    signalKind,
    samplingRateInput,
    timeUnit,
    amplitudeUnit,
    blindTest,
    notes,
  ]);

  if (!isOpen) return null;

  const canLaunch =
    Boolean(candidateDataset) && candidateDataset!.qualityReport.overallStatus !== 'FAIL';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Import Multi-Format et Test Aveugle"
    >
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full p-5 shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center space-x-2">
            <Upload className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-100 font-mono">
                Import Multi-Format &amp; Protocole Aveugle (aetherq.dataset.v1)
              </h2>
              <p className="text-[11px] text-slate-400 font-mono">
                CSV • JSON/JSONL • TXT • ZIP (sans exécution) • H5/HDF5 • MAT • XLS/XLSX • NPY/NPZ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              abortFlagRef.current = true;
              setIsParsing(false);
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Fermer la fenêtre d'import"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-xs font-mono">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`px-3 py-1 rounded ${
                inputMode === 'file' ? 'bg-cyan-500/20 text-cyan-300 font-semibold' : 'text-slate-400'
              }`}
            >
              Fichier / Archive (8 formats)
            </button>
            <button
              type="button"
              onClick={() => setInputMode('paste')}
              className={`px-3 py-1 rounded ${
                inputMode === 'paste' ? 'bg-cyan-500/20 text-cyan-300 font-semibold' : 'text-slate-400'
              }`}
            >
              Saisie / Texte / Témoins
            </button>
          </div>

          <div className="flex items-center space-x-2 text-xs font-mono">
            <button
              type="button"
              onClick={() => void handleLoadBlindSamplePreset('henon')}
              className="px-2.5 py-1 rounded-lg bg-cyan-950/70 border border-cyan-800 text-cyan-300 hover:bg-cyan-900/60"
            >
              Témoin Mystère #A
            </button>
            <button
              type="button"
              onClick={() => void handleLoadBlindSamplePreset('ar1')}
              className="px-2.5 py-1 rounded-lg bg-amber-950/60 border border-amber-800 text-amber-300 hover:bg-amber-900/60"
            >
              Témoin Mystère #B
            </button>
          </div>
        </div>

        {/* File Dropzone or Paste Input */}
        {inputMode === 'file' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFileSelected(f);
            }}
            className={`border-2 border-dashed rounded-xl p-4 text-center transition ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/30'
                : 'border-slate-700 bg-slate-950/60 hover:border-slate-600'
            }`}
          >
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <label className="px-4 py-2 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 cursor-pointer text-xs font-mono font-semibold">
                <span>Sélectionner un fichier local</span>
                <input
                  type="file"
                  accept=".csv,.json,.jsonl,.ndjson,.txt,.dat,.tsv,.zip,.h5,.hdf5,.he5,.mat,.xls,.xlsx,.npy,.npz"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileSelected(f);
                  }}
                  className="hidden"
                />
              </label>
              <span className="text-xs text-slate-400">
                ou glissez-déposez ici (les fichiers originaux restent strictement en lecture seule)
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>Collez un CSV, JSON ou liste numérique brute (&ge; 40 points) :</span>
              <div className="flex items-center space-x-2">
                <label htmlFor="delim-select">Séparateur :</label>
                <select
                  id="delim-select"
                  value={delimiterOverride}
                  onChange={(e) => setDelimiterOverride(e.target.value)}
                  className="bg-slate-950 border border-slate-700 rounded px-2 py-0.5 text-slate-200"
                >
                  <option value="auto">Auto</option>
                  <option value=",">Virgule (,)</option>
                  <option value=";">Point-virgule (;)</option>
                  <option value="\t">Tabulation</option>
                  <option value="whitespace">Espaces</option>
                </select>
              </div>
            </div>
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Ex: time,I,Q&#10;0,0.12,-0.45&#10;1,0.18,-0.41..."
              className="w-full p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleInspectPaste()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-mono"
              >
                Inspecter les Colonnes
              </button>
            </div>
          </div>
        )}

        {/* Parsing Progress */}
        {isParsing && (
          <div className="p-3 rounded-lg bg-cyan-950/40 border border-cyan-800 flex items-center justify-between text-xs font-mono text-cyan-200">
            <span>{parseProgressText || 'Inspection en cours...'}</span>
            <button
              type="button"
              onClick={() => {
                abortFlagRef.current = true;
                setIsParsing(false);
              }}
              className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:text-white"
            >
              Annuler
            </button>
          </div>
        )}

        {/* File Fingerprint & Error */}
        {preview && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] font-mono">
              <div>
                <span className="text-slate-500 block">Fichier &amp; Format</span>
                <span className="text-slate-200 font-semibold break-all">
                  {preview.fileName} [{preview.format}]
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Volume &amp; Lignes</span>
                <span className="text-slate-200">
                  {(preview.fileSizeBytes / 1024).toFixed(1)} Ko • {preview.totalRowCount} ligne(s)
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Empreinte SHA-256</span>
                <span className="text-cyan-300 break-all">{preview.fileSha256}</span>
              </div>
            </div>

            {preview.error && (
              <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-700 text-rose-200 text-xs font-mono flex items-start space-x-2">
                <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{preview.error}</span>
              </div>
            )}

            {/* Container Browser (ZIP / HDF5 / XLSX / MAT / NPZ) */}
            {preview.containerItems.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <div className="flex items-center space-x-2 text-cyan-300 font-semibold">
                    <FileArchive className="w-4 h-4" />
                    <span>
                      Inspecteur de Conteneur ({preview.containerItems.length} élément(s))
                    </span>
                  </div>
                  {preview.selectedContainerItem && (
                    <span className="text-[11px] text-emerald-300">
                      Sélection active : {preview.selectedContainerItem}
                    </span>
                  )}
                </div>

                <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/80 border border-slate-800 rounded-lg">
                  {preview.containerItems.map((item) => {
                    const isSelected = preview.selectedContainerItem === item.id;
                    const isGroup = item.kind === 'hdf5_group';
                    const isBlocked = Boolean(item.isScriptOrNotebook || item.blockedReason);
                    return (
                      <div
                        key={item.id}
                        className={`p-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono ${
                          isSelected ? 'bg-cyan-950/40' : 'bg-slate-900/40'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center space-x-2">
                            <span className="text-slate-200 font-semibold">{item.name}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px]">
                              {item.kind}
                            </span>
                            {item.shape && (
                              <span className="text-cyan-400">shape=[{item.shape.join('×')}]</span>
                            )}
                            {item.dtype && <span className="text-purple-300">{item.dtype}</span>}
                          </div>
                          {item.attributes && Object.keys(item.attributes).length > 0 && (
                            <div className="text-[10px] text-slate-400">
                              Attributs : {JSON.stringify(item.attributes)}
                            </div>
                          )}
                          {isBlocked && (
                            <div className="text-[10px] text-rose-400 flex items-center space-x-1">
                              <Lock className="w-3 h-3" />
                              <span>{item.blockedReason}</span>
                            </div>
                          )}
                        </div>

                        {!isGroup && !isBlocked && rawBytes && (
                          <button
                            type="button"
                            onClick={() => void inspectFileBytes(rawBytes, rawFileName, item.id)}
                            className={`px-2.5 py-1 rounded border text-[11px] ${
                              isSelected
                                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold'
                                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                            }`}
                          >
                            {isSelected ? 'Sélectionné' : 'Charger cet élément'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Preview Table (First 10 rows) */}
            {preview.columns.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center space-x-2 text-xs font-mono text-slate-200 font-semibold">
                  <FileSpreadsheet className="w-4 h-4 text-cyan-400" />
                  <span>Aperçu des 10 premières lignes ({preview.columns.length} colonne(s))</span>
                </div>
                <div className="overflow-x-auto max-h-44 border border-slate-800 rounded-lg">
                  <table className="w-full text-left text-[11px] font-mono">
                    <thead className="bg-slate-900 text-slate-300 border-b border-slate-800">
                      <tr>
                        <th className="px-2 py-1.5 text-slate-500">#</th>
                        {preview.columns.map((col) => (
                          <th key={col.name} className="px-2 py-1.5 whitespace-nowrap">
                            {col.name}{' '}
                            <span className="text-[10px] text-cyan-400">({col.inferredType})</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-slate-300">
                      {preview.previewRows.map((row, idx) => (
                        <tr key={idx}>
                          <td className="px-2 py-1 text-slate-500">{idx}</td>
                          {preview.columns.map((col) => (
                            <td key={col.name} className="px-2 py-1 whitespace-nowrap">
                              {row[col.name] === null || row[col.name] === undefined
                                ? 'null'
                                : String(row[col.name])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Explicit Mapping & Provenance Form */}
            {preview.columns.length > 0 && !preview.containerSelectionRequired && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Left: Explicit Channel Mapping */}
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <h3 className="text-xs font-mono font-bold text-cyan-300 uppercase tracking-wider">
                    1. Mapping Explicite des Canaux
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
                    {(
                      [
                        { key: 'value', label: 'Signal scalaire (value)' },
                        { key: 'time', label: 'Axe temporel (time)' },
                        { key: 'I', label: 'Quadrature I' },
                        { key: 'Q', label: 'Quadrature Q' },
                        { key: 'shot_id', label: 'Identifiant tir (shot_id)' },
                        { key: 'state', label: 'Label état (state)' },
                      ] as const
                    ).map((field) => (
                      <div key={field.key}>
                        <label
                          htmlFor={`map-${field.key}`}
                          className="block text-[10px] text-slate-400 mb-1"
                        >
                          {field.label}
                        </label>
                        <select
                          id={`map-${field.key}`}
                          value={mapping[field.key] || ''}
                          onChange={(e) =>
                            setMapping((prev) => ({
                              ...prev,
                              [field.key]: e.target.value || null,
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200 text-xs"
                        >
                          <option value="">-- Non mappé --</option>
                          {preview.columns.map((col) => (
                            <option key={col.name} value={col.name}>
                              {col.name} ({col.inferredType})
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: Provenance, Signal Kind & Units (never guessed) */}
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <h3 className="text-xs font-mono font-bold text-amber-300 uppercase tracking-wider">
                    2. Provenance &amp; Unités (Jamais Devinées)
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
                    <div className="col-span-2">
                      <label htmlFor="meta-title" className="block text-[10px] text-slate-400 mb-1">
                        Titre du jeu (masqué à l’analyseur en mode aveugle)
                      </label>
                      <input
                        id="meta-title"
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200"
                      />
                    </div>
                    <div>
                      <label htmlFor="meta-prov" className="block text-[10px] text-slate-400 mb-1">
                        provenance_class
                      </label>
                      <select
                        id="meta-prov"
                        value={provenanceClass}
                        onChange={(e) => setProvenanceClass(e.target.value as ProvenanceClass)}
                        className="w-full px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200"
                      >
                        <option value="unknown">unknown</option>
                        <option value="experimental">experimental</option>
                        <option value="simulation">simulation</option>
                        <option value="derived">derived</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="meta-signal" className="block text-[10px] text-slate-400 mb-1">
                        signal_kind
                      </label>
                      <select
                        id="meta-signal"
                        value={signalKind}
                        onChange={(e) => setSignalKind(e.target.value as SignalKind)}
                        className="w-full px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200"
                      >
                        <option value="unknown">unknown</option>
                        <option value="raw_iq_waveform">raw_iq_waveform</option>
                        <option value="integrated_iq">integrated_iq</option>
                        <option value="averaged_iq_sweep">averaged_iq_sweep</option>
                        <option value="shot_counts">shot_counts</option>
                        <option value="bitstrings">bitstrings</option>
                        <option value="state_probabilities">state_probabilities</option>
                        <option value="pulse_envelope">pulse_envelope</option>
                        <option value="derived_series">derived_series</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="meta-tunit" className="block text-[10px] text-slate-400 mb-1">
                        Unité temps
                      </label>
                      <select
                        id="meta-tunit"
                        value={timeUnit}
                        onChange={(e) => setTimeUnit(e.target.value as TimeUnit)}
                        className="w-full px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200"
                      >
                        <option value="unknown">unknown (non documenté)</option>
                        <option value="s">s</option>
                        <option value="ms">ms</option>
                        <option value="us">us</option>
                        <option value="ns">ns</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="meta-fs" className="block text-[10px] text-slate-400 mb-1">
                        Fréq. échantillonnage (Hz, optionnel)
                      </label>
                      <input
                        id="meta-fs"
                        type="number"
                        step="any"
                        placeholder="null (non documenté)"
                        value={samplingRateInput}
                        onChange={(e) => setSamplingRateInput(e.target.value)}
                        className="w-full px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Live Quality Gates Report (G0 / G1 / G2) */}
            {candidateDataset && (
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 text-xs font-mono font-bold text-slate-200">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Rapport de Validation Pré-Analyse (G0 / G1 / G2)</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold border ${
                      candidateDataset.qualityReport.overallStatus === 'PASS'
                        ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700'
                        : candidateDataset.qualityReport.overallStatus === 'WARN'
                        ? 'bg-amber-950/70 text-amber-300 border-amber-700'
                        : 'bg-rose-950/70 text-rose-300 border-rose-700'
                    }`}
                  >
                    Statut : {candidateDataset.qualityReport.overallStatus}
                  </span>
                </div>

                {candidateDataset.qualityReport.blockingReasons.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-700 text-rose-200 text-xs font-mono space-y-1">
                    {candidateDataset.qualityReport.blockingReasons.map((reason, idx) => (
                      <div key={idx} className="flex items-start space-x-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400 mt-0.5" />
                        <span>{reason}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] font-mono">
                  {candidateDataset.qualityReport.gates.map((gate) => (
                    <div
                      key={gate.gate}
                      className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 space-y-1"
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-slate-200">{gate.gate}</span>
                        <span
                          className={
                            gate.status === 'PASS'
                              ? 'text-emerald-400'
                              : gate.status === 'WARN'
                              ? 'text-amber-300'
                              : 'text-rose-400'
                          }
                        >
                          {gate.status}
                        </span>
                      </div>
                      {gate.checks.map((chk, idx) => (
                        <div key={idx} className="flex items-start space-x-1 text-[10px] text-slate-400">
                          {chk.passed ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0 mt-0.5" />
                          )}
                          <span>{chk.detail}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Blind Mode & Submit Footer */}
        <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-slate-300">
            <label className="flex items-center space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={blindTest}
                onChange={(e) => setBlindTest(e.target.checked)}
                className="accent-purple-500 rounded"
              />
              <span className="flex items-center space-x-1 text-purple-300 font-semibold">
                <EyeOff className="w-3.5 h-3.5" />
                <span>Mode Aveugle Strict (masque provenance &amp; labels jusqu’au scellement)</span>
              </span>
            </label>

            <label className="flex items-center space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={saveToLibrary}
                onChange={(e) => setSaveToLibrary(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              <span className="text-slate-300">Enregistrer dans la Bibliothèque</span>
            </label>
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={!canLaunch}
              onClick={() => {
                if (candidateDataset && canLaunch) {
                  onCompleteAnalysis(candidateDataset, saveToLibrary);
                }
              }}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-mono font-bold transition"
            >
              Exécuter l’Analyse
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
