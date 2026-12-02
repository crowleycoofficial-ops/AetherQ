/**
 * Adaptateurs binaires et conteneurs pour AETHER-Q :
 * - ZIP (extraction sélective sans exécuter scripts/.ipynb/.py)
 * - XLSX / XLS (listage des feuilles et sélection explicite)
 * - HDF5 / H5 (inspection groupes, datasets, shapes, attributs via jsfive)
 * - MAT (parseur MATLAB v5 avec support complexe/zlib via pako, + délégation HDF5 v7.3)
 * - NPY / NPZ (parseur NumPy typé pur TS ; refuse strictement les objets pickle '|O')
 */

import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import * as hdf5 from 'jsfive';
import * as pako from 'pako';
import {
  ContainerItemInfo,
  ParsedTablePreview,
  SupportedFormat,
} from '../types';
import { decodeUtf8 } from './sha256';
import {
  detectFormatFromName,
  inferColumns,
  inspectCsvOrTxt,
  inspectJson,
} from './tabularAdapters';

const MAX_BROWSER_ARCHIVE_BYTES = 250 * 1024 * 1024; // 250 Mo max en mémoire navigateur
const MAX_ARRAY_ROWS = 100_000;

const BLOCKED_SCRIPT_EXTENSIONS = [
  '.ipynb',
  '.py',
  '.pyc',
  '.sh',
  '.bash',
  '.zsh',
  '.bat',
  '.cmd',
  '.ps1',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
];

function getZipLoader(): typeof JSZip {
  const mod = JSZip as unknown as { loadAsync?: typeof JSZip['loadAsync']; default?: typeof JSZip };
  return mod.loadAsync ? (mod as unknown as typeof JSZip) : mod.default!;
}

function getXlsxLib(): typeof XLSX {
  const mod = XLSX as unknown as { read?: typeof XLSX['read']; default?: typeof XLSX };
  return mod.read ? (mod as unknown as typeof XLSX) : mod.default!;
}

function getPakoInflate(): (data: Uint8Array) => Uint8Array {
  const mod = pako as unknown as { inflate?: typeof pako.inflate; default?: { inflate: typeof pako.inflate } };
  return mod.inflate ? mod.inflate : mod.default!.inflate;
}

function getHdf5FileCtor(): typeof hdf5.File {
  const mod = hdf5 as unknown as { File?: typeof hdf5.File; default?: { File: typeof hdf5.File } };
  return mod.File ? mod.File : mod.default!.File;
}

export function isBlockedScriptName(entryName: string): boolean {
  const lower = entryName.toLowerCase();
  return BLOCKED_SCRIPT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

// ============================================================================
// 1. ADAPTATEUR ZIP (Extraction sélective + blocage scripts/notebooks)
// ============================================================================

export async function inspectZipArchive(
  bytes: Uint8Array,
  fileName: string,
  fileSha256: string,
  selectedEntry?: string
): Promise<ParsedTablePreview> {
  const warnings: string[] = [];

  if (bytes.byteLength > MAX_BROWSER_ARCHIVE_BYTES) {
    return {
      format: 'ZIP',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: true,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings,
      error: `Archive trop volumineuse (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} Mo > 250 Mo). Ne pas charger une archive proche de 1 Go entièrement en mémoire navigateur ; extrayez sélectivement un fichier cible hors ligne.`,
    };
  }

  try {
    const ZipCtor = getZipLoader();
    const zip = await ZipCtor.loadAsync(bytes);
    const items: ContainerItemInfo[] = [];

    for (const [entryPath, zipObj] of Object.entries(zip.files)) {
      if (zipObj.dir) continue;
      const blocked = isBlockedScriptName(entryPath);
      const fmt = blocked ? null : detectFormatFromName(entryPath);
      const uncompressedSize = (zipObj as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;

      items.push({
        id: entryPath,
        name: entryPath,
        kind: 'zip_entry',
        sizeBytes: typeof uncompressedSize === 'number' ? uncompressedSize : undefined,
        isScriptOrNotebook: blocked,
        blockedReason: blocked
          ? 'Script ou notebook bloqué : aucune exécution automatique autorisée.'
          : undefined,
        supportedFormat: fmt,
      });
    }

    const blockedCount = items.filter((i) => i.isScriptOrNotebook).length;
    if (blockedCount > 0) {
      warnings.push(
        `${blockedCount} fichier(s) script/notebook (.ipynb/.py/...) détecté(s) et verrouillé(s) en lecture non exécutable.`
      );
    }

    const selectable = items.filter((i) => !i.isScriptOrNotebook && i.supportedFormat !== null);
    const targetName =
      selectedEntry || (items.length === 1 && selectable.length === 1 ? selectable[0].id : undefined);

    if (!targetName) {
      return {
        format: 'ZIP',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems: items,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { archiveEntriesCount: items.length, blockedScriptsCount: blockedCount },
        warnings,
        error:
          selectable.length === 0
            ? 'Aucun fichier de données supporté (CSV, JSON, TXT, MAT, HDF5, XLSX, NPY/NPZ) trouvé dans cette archive.'
            : undefined,
      };
    }

    const chosenMeta = items.find((i) => i.id === targetName);
    if (!chosenMeta) {
      return {
        format: 'ZIP',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems: items,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: {},
        warnings,
        error: `Entrée "${targetName}" introuvable dans l'archive ZIP.`,
      };
    }

    if (chosenMeta.isScriptOrNotebook) {
      return {
        format: 'ZIP',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems: items,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: {},
        warnings,
        error: `Sécurité : l'entrée "${targetName}" est un script ou notebook. Son exécution et son parsing comme série sont bloqués.`,
      };
    }

    const entryBytes = await zip.files[targetName].async('uint8array');
    const subPreview = await inspectBytesByFormat(
      entryBytes,
      targetName,
      fileSha256,
      chosenMeta.supportedFormat || undefined
    );

    return {
      ...subPreview,
      format: subPreview.format,
      fileName: `${fileName} :: ${targetName}`,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: subPreview.containerSelectionRequired,
      containerItems: items.concat(
        subPreview.containerItems.map((ci) => ({
          ...ci,
          id: `${targetName}::${ci.id}`,
          name: `${targetName} -> ${ci.name}`,
        }))
      ),
      selectedContainerItem: targetName,
      warnings: warnings.concat(subPreview.warnings),
      metadataHints: {
        ...subPreview.metadataHints,
        outerZipFile: fileName,
        outerZipSha256: fileSha256,
        selectedZipEntry: targetName,
        blockedScriptsCount: blockedCount,
      },
    };
  } catch (err) {
    return {
      format: 'ZIP',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings,
      error: `Erreur lecture ZIP : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ============================================================================
// 2. ADAPTATEUR XLSX / XLS (Feuilles & plages)
// ============================================================================

export function inspectXlsxWorkbook(
  bytes: Uint8Array,
  fileName: string,
  fileSha256: string,
  selectedSheet?: string
): ParsedTablePreview {
  const warnings: string[] = [];
  try {
    const xlsxLib = getXlsxLib();
    const workbook = xlsxLib.read(bytes, { type: 'array' });
    const sheetNames = workbook.SheetNames || [];

    const containerItems: ContainerItemInfo[] = sheetNames.map((name) => {
      const ws = workbook.Sheets[name];
      const ref = ws?.['!ref'] || 'vide';
      return {
        id: name,
        name,
        kind: 'xlsx_sheet',
        attributes: { range: ref },
        supportedFormat: 'XLSX',
      };
    });

    if (sheetNames.length === 0) {
      return {
        format: 'XLSX',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: false,
        containerItems: [],
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: {},
        warnings,
        error: 'Classeur Excel sans aucune feuille lisible.',
      };
    }

    const activeSheet = selectedSheet && sheetNames.includes(selectedSheet)
      ? selectedSheet
      : sheetNames.length === 1
      ? sheetNames[0]
      : undefined;

    if (!activeSheet) {
      return {
        format: 'XLSX',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { sheetCount: sheetNames.length },
        warnings: ['Plusieurs feuilles détectées : sélectionnez explicitement la feuille cible.'],
      };
    }

    const sheet = workbook.Sheets[activeSheet];
    const jsonRows = xlsxLib.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: null,
      raw: true,
    });

    const sliced = jsonRows.slice(0, MAX_ARRAY_ROWS);
    if (jsonRows.length > MAX_ARRAY_ROWS) {
      warnings.push(`Feuille tronquée à ${MAX_ARRAY_ROWS} lignes.`);
    }

    const rows: Record<string, string | number | null>[] = sliced.map((r) => {
      const out: Record<string, string | number | null> = {};
      for (const [k, v] of Object.entries(r)) {
        if (typeof v === 'number' || typeof v === 'string') {
          out[k] = v;
        } else if (v === null || v === undefined) {
          out[k] = null;
        } else {
          out[k] = String(v);
        }
      }
      return out;
    });

    return {
      format: 'XLSX',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems,
      selectedContainerItem: activeSheet,
      columns: inferColumns(rows),
      previewRows: rows.slice(0, 10),
      allRows: rows,
      totalRowCount: rows.length,
      metadataHints: {
        sheetNames,
        activeSheet,
        range: sheet['!ref'] || null,
      },
      warnings,
    };
  } catch (err) {
    return {
      format: 'XLSX',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings,
      error: `Erreur lecture XLSX/XLS : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ============================================================================
// 3. ADAPTATEUR NPY / NPZ (Sans désérialisation pickle)
// ============================================================================

interface NpyParsedResult {
  descr: string;
  fortranOrder: boolean;
  shape: number[];
  rows: Record<string, string | number | null>[];
  warnings: string[];
}

function parseNpyBinary(bytes: Uint8Array): NpyParsedResult {
  // Magic: \x93NUMPY
  if (
    bytes.length < 10 ||
    bytes[0] !== 0x93 ||
    bytes[1] !== 0x4e ||
    bytes[2] !== 0x55 ||
    bytes[3] !== 0x4d ||
    bytes[4] !== 0x50 ||
    bytes[5] !== 0x59
  ) {
    throw new Error('En-tête magique NPY invalide (\\x93NUMPY absent).');
  }

  const major = bytes[6];
  const minor = bytes[7];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let headerLen = 0;
  let dataOffset = 0;
  if (major === 1) {
    headerLen = view.getUint16(8, true);
    dataOffset = 10 + headerLen;
  } else if (major === 2 || major === 3) {
    headerLen = view.getUint32(8, true);
    dataOffset = 12 + headerLen;
  } else {
    throw new Error(`Version NPY non supportée : ${major}.${minor}`);
  }

  const headerText = new TextDecoder('latin1')
    .decode(bytes.subarray(dataOffset - headerLen, dataOffset))
    .trim();

  const descrMatch = headerText.match(/['"]descr['"]\s*:\s*['"]([^'"]+)['"]/);
  const fortranMatch = headerText.match(/['"]fortran_order['"]\s*:\s*(True|False)/);
  const shapeMatch = headerText.match(/['"]shape['"]\s*:\s*\(([^)]*)\)/);

  if (!descrMatch || !shapeMatch) {
    throw new Error(`En-tête NPY illisible : ${headerText}`);
  }

  const descr = descrMatch[1];
  const fortranOrder = fortranMatch ? fortranMatch[1] === 'True' : false;
  const shape = shapeMatch[1]
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => Number(s));

  // SÉCURITÉ CRITIQUE : Refuser strictement tout tableau contenant des objets pickle ('O')
  if (/O/.test(descr)) {
    throw new Error(
      `Sécurité : le dtype NumPy "${descr}" requiert une désérialisation pickle Python, strictement interdite.`
    );
  }

  const littleEndian = !descr.startsWith('>');
  const typeCode = descr.replace(/^[<>|=]/, '');
  const totalElems = shape.length === 0 ? 1 : shape.reduce((a, b) => a * b, 1);
  const warnings: string[] = [];

  const readScalar = (offset: number): number => {
    switch (typeCode) {
      case 'f8':
        return view.getFloat64(offset, littleEndian);
      case 'f4':
        return view.getFloat32(offset, littleEndian);
      case 'i8':
        return Number(view.getBigInt64(offset, littleEndian));
      case 'u8':
        return Number(view.getBigUint64(offset, littleEndian));
      case 'i4':
        return view.getInt32(offset, littleEndian);
      case 'u4':
        return view.getUint32(offset, littleEndian);
      case 'i2':
        return view.getInt16(offset, littleEndian);
      case 'u2':
        return view.getUint16(offset, littleEndian);
      case 'i1':
        return view.getInt8(offset);
      case 'u1':
      case 'b1':
        return view.getUint8(offset);
      default:
        throw new Error(`Dtype NumPy non supporté : "${descr}"`);
    }
  };

  if (typeCode === 'c16' || typeCode === 'c8') {
    const elemBytes = typeCode === 'c16' ? 16 : 8;
    const halfBytes = elemBytes / 2;
    const count = Math.min(totalElems, MAX_ARRAY_ROWS);
    if (totalElems > MAX_ARRAY_ROWS) {
      warnings.push(`Tableau complexe tronqué à ${MAX_ARRAY_ROWS} échantillons.`);
    }
    const rows: Record<string, string | number | null>[] = [];
    for (let i = 0; i < count; i++) {
      const off = dataOffset + i * elemBytes;
      const re =
        halfBytes === 8
          ? view.getFloat64(off, littleEndian)
          : view.getFloat32(off, littleEndian);
      const im =
        halfBytes === 8
          ? view.getFloat64(off + 8, littleEndian)
          : view.getFloat32(off + 4, littleEndian);
      rows.push({ I: re, Q: im });
    }
    return { descr, fortranOrder, shape, rows, warnings };
  }

  const byteSizeMatch = typeCode.match(/(\d+)$/);
  const strideBytes = byteSizeMatch ? Number(byteSizeMatch[1]) : 8;

  if (shape.length <= 1) {
    const count = Math.min(totalElems, MAX_ARRAY_ROWS);
    if (totalElems > MAX_ARRAY_ROWS) {
      warnings.push(`Tableau 1D tronqué à ${MAX_ARRAY_ROWS} échantillons.`);
    }
    const rows: Record<string, string | number | null>[] = [];
    for (let i = 0; i < count; i++) {
      rows.push({ value: readScalar(dataOffset + i * strideBytes) });
    }
    return { descr, fortranOrder, shape, rows, warnings };
  }

  // Cas 2D : shape = [R, C]
  const numRows = shape[0];
  const numCols = shape.slice(1).reduce((a, b) => a * b, 1);
  const cappedRows = Math.min(numRows, MAX_ARRAY_ROWS);
  if (numRows > MAX_ARRAY_ROWS) {
    warnings.push(`Tableau 2D tronqué à ${MAX_ARRAY_ROWS} lignes.`);
  }
  const rows: Record<string, string | number | null>[] = [];
  for (let r = 0; r < cappedRows; r++) {
    const row: Record<string, string | number | null> = {};
    for (let c = 0; c < Math.min(numCols, 32); c++) {
      const idx = fortranOrder ? c * numRows + r : r * numCols + c;
      row[`col_${c}`] = readScalar(dataOffset + idx * strideBytes);
    }
    rows.push(row);
  }
  if (numCols > 32) {
    warnings.push(`Affichage limité aux 32 premières colonnes (sur ${numCols}).`);
  }

  return { descr, fortranOrder, shape, rows, warnings };
}

export async function inspectNpyOrNpz(
  bytes: Uint8Array,
  fileName: string,
  fileSha256: string,
  selectedKey?: string
): Promise<ParsedTablePreview> {
  const isNpz = fileName.toLowerCase().endsWith('.npz');
  const format: SupportedFormat = isNpz ? 'NPZ' : 'NPY';

  if (!isNpz) {
    try {
      const parsed = parseNpyBinary(bytes);
      return {
        format: 'NPY',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: false,
        containerItems: [
          {
            id: 'root',
            name: fileName,
            kind: 'npz_array',
            shape: parsed.shape,
            dtype: parsed.descr,
          },
        ],
        selectedContainerItem: 'root',
        columns: inferColumns(parsed.rows),
        previewRows: parsed.rows.slice(0, 10),
        allRows: parsed.rows,
        totalRowCount: parsed.rows.length,
        metadataHints: {
          dtype: parsed.descr,
          shape: parsed.shape,
          fortranOrder: parsed.fortranOrder,
          missingUnitsWarning: 'Les fichiers NPY bruts ne contiennent pas d’unités ni de fréquence d’échantillonnage.',
        },
        warnings: [
          ...parsed.warnings,
          'Unités et taux d’échantillonnage absents du format NPY : renseignez-les explicitement ou conservez unknown/null.',
        ],
      };
    } catch (err) {
      return {
        format: 'NPY',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: false,
        containerItems: [],
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: {},
        warnings: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // NPZ (archive ZIP d'entrées .npy)
  try {
    const ZipCtor = getZipLoader();
    const zip = await ZipCtor.loadAsync(bytes);
    const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir && k.endsWith('.npy'));
    const containerItems: ContainerItemInfo[] = [];

    for (const entryName of entries) {
      const entryBytes = await zip.files[entryName].async('uint8array');
      try {
        const meta = parseNpyBinary(entryBytes.subarray(0, Math.min(entryBytes.length, 4096)));
        containerItems.push({
          id: entryName,
          name: entryName,
          kind: 'npz_array',
          sizeBytes: entryBytes.byteLength,
          shape: meta.shape,
          dtype: meta.descr,
        });
      } catch (err) {
        containerItems.push({
          id: entryName,
          name: entryName,
          kind: 'npz_array',
          sizeBytes: entryBytes.byteLength,
          blockedReason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const activeKey =
      selectedKey && entries.includes(selectedKey)
        ? selectedKey
        : entries.length === 1
        ? entries[0]
        : undefined;

    if (!activeKey) {
      return {
        format: 'NPZ',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { arrayCount: entries.length },
        warnings: ['Archive NPZ multi-tableaux : sélectionnez explicitement un tableau NumPy.'],
      };
    }

    const rawArr = await zip.files[activeKey].async('uint8array');
    const parsed = parseNpyBinary(rawArr);
    return {
      format: 'NPZ',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems,
      selectedContainerItem: activeKey,
      columns: inferColumns(parsed.rows),
      previewRows: parsed.rows.slice(0, 10),
      allRows: parsed.rows,
      totalRowCount: parsed.rows.length,
      metadataHints: {
        activeArray: activeKey,
        dtype: parsed.descr,
        shape: parsed.shape,
      },
      warnings: parsed.warnings,
    };
  } catch (err) {
    return {
      format: 'NPZ',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings: [],
      error: `Erreur lecture NPZ : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ============================================================================
// 4. ADAPTATEUR HDF5 / H5 (via jsfive — groupes, datasets, shapes, attributs)
// ============================================================================

function flattenNumericArray(val: unknown): number[] {
  if (!val) return [];
  if (ArrayBuffer.isView(val)) {
    const arr = val as unknown as ArrayLike<number>;
    const out: number[] = [];
    for (let i = 0; i < Math.min(arr.length, MAX_ARRAY_ROWS * 8); i++) {
      out.push(Number(arr[i]));
    }
    return out;
  }
  if (Array.isArray(val)) {
    const out: number[] = [];
    const stack: unknown[] = [val];
    while (stack.length > 0 && out.length < MAX_ARRAY_ROWS * 8) {
      const curr = stack.shift();
      if (Array.isArray(curr)) {
        for (let i = curr.length - 1; i >= 0; i--) stack.unshift(curr[i]);
      } else if (typeof curr === 'number') {
        out.push(curr);
      } else if (curr !== null && curr !== undefined && Number.isFinite(Number(curr))) {
        out.push(Number(curr));
      }
    }
    return out;
  }
  return [];
}

export function inspectHdf5File(
  bytes: Uint8Array,
  fileName: string,
  fileSha256: string,
  selectedPath?: string
): ParsedTablePreview {
  const warnings: string[] = [];
  try {
    const Hdf5File = getHdf5FileCtor();
    const ab = toExactArrayBuffer(bytes);
    const h5File = new Hdf5File(ab, fileName);

    const containerItems: ContainerItemInfo[] = [];
    const datasetMap = new Map<string, hdf5.Dataset>();
    const groupAttrsMap = new Map<string, Record<string, unknown>>();

    const walkGroup = (grp: hdf5.Group, prefix: string) => {
      try {
        groupAttrsMap.set(prefix || '/', grp.attrs || {});
      } catch {
        // Ignorer attributs non décodables
      }
      for (const key of grp.keys || []) {
        const fullPath = prefix ? `${prefix}/${key}` : key;
        let child: hdf5.Group | hdf5.Dataset | null = null;
        try {
          child = grp.get(key);
        } catch {
          continue;
        }
        if (!child) continue;
        if ('keys' in child && Array.isArray(child.keys)) {
          let attrs: Record<string, unknown> = {};
          try {
            attrs = child.attrs || {};
          } catch {
            attrs = {};
          }
          containerItems.push({
            id: fullPath,
            name: fullPath,
            kind: 'hdf5_group',
            attributes: attrs,
          });
          walkGroup(child as hdf5.Group, fullPath);
        } else {
          const ds = child as hdf5.Dataset;
          let attrs: Record<string, unknown> = {};
          try {
            attrs = ds.attrs || {};
          } catch {
            attrs = {};
          }
          datasetMap.set(fullPath, ds);
          containerItems.push({
            id: fullPath,
            name: fullPath,
            kind: 'hdf5_dataset',
            shape: Array.isArray(ds.shape) ? ds.shape : [],
            dtype: String(ds.dtype || 'unknown'),
            attributes: attrs,
          });
        }
      }
    };

    walkGroup(h5File, '');

    const datasetsOnly = containerItems.filter((c) => c.kind === 'hdf5_dataset');
    if (datasetsOnly.length === 0) {
      return {
        format: 'HDF5',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: false,
        containerItems,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { rootAttrs: groupAttrsMap.get('/') || {} },
        warnings,
        error: 'Aucun dataset HDF5 lisible trouvé dans ce fichier.',
      };
    }

    const activePath =
      selectedPath && datasetMap.has(selectedPath)
        ? selectedPath
        : datasetsOnly.length === 1
        ? datasetsOnly[0].id
        : undefined;

    if (!activePath) {
      return {
        format: 'HDF5',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: {
          datasetCount: datasetsOnly.length,
          groupCount: containerItems.filter((c) => c.kind === 'hdf5_group').length,
          rootAttrs: groupAttrsMap.get('/') || {},
        },
        warnings: [
          'Fichier HDF5 multi-datasets : inspectez les groupes, dimensions (shape) et attributs puis sélectionnez un dataset.',
        ],
      };
    }

    const ds = datasetMap.get(activePath)!;
    const shape = Array.isArray(ds.shape) ? ds.shape : [];
    const dsAttrs = ds.attrs || {};
    const flat = flattenNumericArray(ds.value);

    if (flat.length === 0) {
      return {
        format: 'HDF5',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems,
        selectedContainerItem: activePath,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { datasetPath: activePath, shape, dtype: ds.dtype, attrs: dsAttrs },
        warnings,
        error: `Le dataset HDF5 "${activePath}" ne contient pas de valeurs numériques exploitables (dtype=${String(ds.dtype)}).`,
      };
    }

    let rows: Record<string, string | number | null>[] = [];
    if (shape.length <= 1) {
      const count = Math.min(flat.length, MAX_ARRAY_ROWS);
      rows = flat.slice(0, count).map((v) => ({ value: v }));
    } else {
      const nRows = Math.min(shape[0], MAX_ARRAY_ROWS);
      const nCols = shape.slice(1).reduce((a, b) => a * b, 1);
      for (let r = 0; r < nRows; r++) {
        const row: Record<string, string | number | null> = {};
        for (let c = 0; c < Math.min(nCols, 32); c++) {
          const val = flat[r * nCols + c];
          row[`col_${c}`] = val !== undefined ? val : null;
        }
        rows.push(row);
      }
      if (nCols > 32) {
        warnings.push(`Dataset 2D tronqué aux 32 premières colonnes (sur ${nCols}).`);
      }
    }

    return {
      format: 'HDF5',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems,
      selectedContainerItem: activePath,
      columns: inferColumns(rows),
      previewRows: rows.slice(0, 10),
      allRows: rows,
      totalRowCount: rows.length,
      metadataHints: {
        datasetPath: activePath,
        shape,
        dtype: String(ds.dtype || 'unknown'),
        attributes: dsAttrs,
        rootAttrs: groupAttrsMap.get('/') || {},
      },
      warnings,
    };
  } catch (err) {
    return {
      format: 'HDF5',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings,
      error: `Erreur lecture HDF5 : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ============================================================================
// 5. ADAPTATEUR MATLAB (.mat v5 binaire + détection v7.3 HDF5)
// ============================================================================

interface MatVariable {
  name: string;
  dims: number[];
  isComplex: boolean;
  mxClass: number;
  real: number[];
  imag: number[];
}

function readMatNumericPayload(
  miType: number,
  buf: Uint8Array,
  littleEndian: boolean
): number[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: number[] = [];
  switch (miType) {
    case 9: {
      // miDOUBLE
      const count = Math.floor(buf.byteLength / 8);
      for (let i = 0; i < count; i++) out.push(view.getFloat64(i * 8, littleEndian));
      return out;
    }
    case 7: {
      // miSINGLE
      const count = Math.floor(buf.byteLength / 4);
      for (let i = 0; i < count; i++) out.push(view.getFloat32(i * 4, littleEndian));
      return out;
    }
    case 5: {
      // miINT32
      const count = Math.floor(buf.byteLength / 4);
      for (let i = 0; i < count; i++) out.push(view.getInt32(i * 4, littleEndian));
      return out;
    }
    case 6: {
      // miUINT32
      const count = Math.floor(buf.byteLength / 4);
      for (let i = 0; i < count; i++) out.push(view.getUint32(i * 4, littleEndian));
      return out;
    }
    case 3: {
      // miINT16
      const count = Math.floor(buf.byteLength / 2);
      for (let i = 0; i < count; i++) out.push(view.getInt16(i * 2, littleEndian));
      return out;
    }
    case 4: {
      // miUINT16
      const count = Math.floor(buf.byteLength / 2);
      for (let i = 0; i < count; i++) out.push(view.getUint16(i * 2, littleEndian));
      return out;
    }
    case 1: {
      // miINT8
      for (let i = 0; i < buf.byteLength; i++) out.push(view.getInt8(i));
      return out;
    }
    case 2: {
      // miUINT8
      for (let i = 0; i < buf.byteLength; i++) out.push(view.getUint8(i));
      return out;
    }
    default:
      return out;
  }
}

function parseMat5MatrixBlock(sub: Uint8Array, littleEndian: boolean): MatVariable | null {
  const view = new DataView(sub.buffer, sub.byteOffset, sub.byteLength);
  let pos = 0;
  const subTags: { dt: number; data: Uint8Array }[] = [];

  while (pos + 8 <= sub.byteLength) {
    const rawT = view.getUint32(pos, littleEndian);
    const smallBytes = littleEndian ? (rawT >>> 16) & 0xffff : rawT & 0xffff;
    const dt = littleEndian ? rawT & 0xffff : (rawT >>> 16) & 0xffff;

    if (smallBytes !== 0 && dt !== 0) {
      const end = Math.min(sub.byteLength, pos + 4 + smallBytes);
      subTags.push({ dt, data: sub.subarray(pos + 4, end) });
      pos += 8;
    } else {
      const dtFull = rawT;
      const len = view.getUint32(pos + 4, littleEndian);
      const start = pos + 8;
      const end = Math.min(sub.byteLength, start + len);
      subTags.push({ dt: dtFull, data: sub.subarray(start, end) });
      pos += 8 + ((len + 7) & ~7);
    }
  }

  if (subTags.length < 4) return null;
  const flagView = new DataView(subTags[0].data.buffer, subTags[0].data.byteOffset, subTags[0].data.byteLength);
  const flags = flagView.getUint32(0, littleEndian);
  const mxClass = flags & 0xff;
  const isComplex = Boolean(flags & 0x0800);

  const dimsRaw = readMatNumericPayload(5, subTags[1].data, littleEndian);
  const name = decodeUtf8(subTags[2].data).replace(/\0/g, '').trim() || 'unnamed';
  const real = readMatNumericPayload(subTags[3].dt, subTags[3].data, littleEndian);
  const imag =
    isComplex && subTags.length >= 5
      ? readMatNumericPayload(subTags[4].dt, subTags[4].data, littleEndian)
      : [];

  return { name, dims: dimsRaw, isComplex, mxClass, real, imag };
}

function parseMat5Variables(bytes: Uint8Array): { headerDesc: string; vars: MatVariable[] } {
  if (bytes.byteLength < 128) {
    throw new Error('Fichier MAT trop court (< 128 octets).');
  }
  const headerDesc = decodeUtf8(bytes.subarray(0, 116)).replace(/\0/g, '').trim();
  const endianTag = String.fromCharCode(bytes[126], bytes[127]);
  const littleEndian = endianTag === 'IM';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const inflate = getPakoInflate();

  const vars: MatVariable[] = [];
  let pos = 128;

  while (pos + 8 <= bytes.byteLength) {
    const dt = view.getUint32(pos, littleEndian);
    const nbytes = view.getUint32(pos + 4, littleEndian);
    const start = pos + 8;
    const end = Math.min(bytes.byteLength, start + nbytes);
    const payload = bytes.subarray(start, end);
    pos += 8 + ((nbytes + 7) & ~7);

    if (dt === 15) {
      // miCOMPRESSED
      const decompressed = inflate(payload);
      const decView = new DataView(
        decompressed.buffer,
        decompressed.byteOffset,
        decompressed.byteLength
      );
      let sp = 0;
      while (sp + 8 <= decompressed.byteLength) {
        const sdt = decView.getUint32(sp, littleEndian);
        const snbytes = decView.getUint32(sp + 4, littleEndian);
        const sub = decompressed.subarray(sp + 8, Math.min(decompressed.byteLength, sp + 8 + snbytes));
        sp += 8 + ((snbytes + 7) & ~7);
        if (sdt === 14) {
          const v = parseMat5MatrixBlock(sub, littleEndian);
          if (v) vars.push(v);
        }
      }
    } else if (dt === 14) {
      const v = parseMat5MatrixBlock(payload, littleEndian);
      if (v) vars.push(v);
    }
  }

  return { headerDesc, vars };
}

export function inspectMatFile(
  bytes: Uint8Array,
  fileName: string,
  fileSha256: string,
  selectedVar?: string
): ParsedTablePreview {
  // Détection MATLAB v7.3 (HDF5)
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x48 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  ) {
    const h5Preview = inspectHdf5File(bytes, fileName, fileSha256, selectedVar);
    return {
      ...h5Preview,
      format: 'MAT',
      warnings: ['Format MATLAB v7.3 (conteneur HDF5) détecté et inspecté via jsfive.', ...h5Preview.warnings],
    };
  }

  try {
    const { headerDesc, vars } = parseMat5Variables(bytes);
    const containerItems: ContainerItemInfo[] = vars.map((v) => ({
      id: v.name,
      name: v.name,
      kind: 'mat_variable',
      shape: v.dims,
      dtype: v.isComplex ? 'complex64/128' : 'numeric',
      attributes: { complex: v.isComplex, length: v.real.length },
    }));

    // Si plusieurs variables complexes IQ0 / IQ1 existent (ex: Zenodo 15957274 fig4e.mat),
    // proposer aussi une vue combinée explicite conservant state_label=0/1.
    const iqVars = vars.filter((v) => v.isComplex && /^IQ\d+$/i.test(v.name));
    if (iqVars.length >= 2) {
      containerItems.push({
        id: '__STACK_IQ_STATES__',
        name: `Combiner (${iqVars.map((v) => v.name).join(' + ')}) avec state_label`,
        kind: 'mat_variable',
        shape: [iqVars.reduce((acc, v) => acc + v.real.length, 0), 3],
        dtype: 'complex_iq_labeled',
        attributes: { states: iqVars.map((v) => v.name) },
      });
    }

    if (vars.length === 0) {
      return {
        format: 'MAT',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: false,
        containerItems: [],
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { headerDesc },
        warnings: [],
        error: 'Aucune variable matricielle numérique trouvée dans ce fichier MAT v5.',
      };
    }

    const activeVar =
      selectedVar && (vars.some((v) => v.name === selectedVar) || selectedVar === '__STACK_IQ_STATES__')
        ? selectedVar
        : vars.length === 1
        ? vars[0].name
        : undefined;

    if (!activeVar) {
      return {
        format: 'MAT',
        fileName,
        fileSizeBytes: bytes.byteLength,
        fileSha256,
        containerSelectionRequired: true,
        containerItems,
        selectedContainerItem: null,
        columns: [],
        previewRows: [],
        allRows: [],
        totalRowCount: 0,
        metadataHints: { headerDesc, variableCount: vars.length },
        warnings: [
          'Fichier MAT multi-variables : sélectionnez explicitement la variable (ou la combinaison d’états IQ) avant mapping.',
        ],
      };
    }

    let rows: Record<string, string | number | null>[] = [];
    if (activeVar === '__STACK_IQ_STATES__') {
      for (const v of iqVars) {
        const stateMatch = v.name.match(/\d+/);
        const stateVal = stateMatch ? Number(stateMatch[0]) : v.name;
        const limit = Math.min(v.real.length, Math.floor(MAX_ARRAY_ROWS / iqVars.length));
        for (let i = 0; i < limit; i++) {
          rows.push({
            I: v.real[i],
            Q: v.imag[i] ?? 0,
            state_label: stateVal,
          });
        }
      }
    } else {
      const target = vars.find((v) => v.name === activeVar)!;
      if (target.isComplex) {
        const count = Math.min(target.real.length, MAX_ARRAY_ROWS);
        rows = [];
        for (let i = 0; i < count; i++) {
          rows.push({ I: target.real[i], Q: target.imag[i] ?? 0 });
        }
      } else if (target.dims.length >= 2 && target.dims[0] > 1 && target.dims[1] > 1) {
        // MATLAB stocke en colonne-majeur
        const nR = Math.min(target.dims[0], MAX_ARRAY_ROWS);
        const nC = Math.min(target.dims[1], 32);
        for (let r = 0; r < nR; r++) {
          const row: Record<string, string | number | null> = {};
          for (let c = 0; c < nC; c++) {
            row[`col_${c}`] = target.real[c * target.dims[0] + r] ?? null;
          }
          rows.push(row);
        }
      } else {
        const count = Math.min(target.real.length, MAX_ARRAY_ROWS);
        rows = target.real.slice(0, count).map((val) => ({ [target.name]: val }));
      }
    }

    return {
      format: 'MAT',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems,
      selectedContainerItem: activeVar,
      columns: inferColumns(rows),
      previewRows: rows.slice(0, 10),
      allRows: rows,
      totalRowCount: rows.length,
      metadataHints: {
        headerDesc,
        selectedVariable: activeVar,
        variables: containerItems.map((c) => ({ name: c.name, shape: c.shape, dtype: c.dtype })),
      },
      warnings: [
        'Fichier MATLAB v5 décodé en lecture seule ; vérifiez les unités physiques (ex: comptes ADC bruts vs Volts) avant l’analyse.',
      ],
    };
  } catch (err) {
    return {
      format: 'MAT',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings: [],
      error: `Erreur lecture MAT : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ============================================================================
// DISPATCHER UNIFIÉ PAR FORMAT
// ============================================================================

export interface InspectFileOptions {
  formatOverride?: SupportedFormat;
  selectedContainerItem?: string;
  delimiterOverride?: string;
}

export async function inspectBytesByFormat(
  bytes: Uint8Array,
  fileName: string,
  fileSha256: string,
  formatOverride?: SupportedFormat,
  options?: InspectFileOptions
): Promise<ParsedTablePreview> {
  const fmt = formatOverride || options?.formatOverride || detectFormatFromName(fileName);
  if (!fmt) {
    return {
      format: 'TXT',
      fileName,
      fileSizeBytes: bytes.byteLength,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: {},
      warnings: [],
      error: `Extension non reconnue pour "${fileName}". Formats supportés : CSV, JSON, TXT, ZIP, H5/HDF5, MAT, XLS/XLSX, NPY/NPZ.`,
    };
  }

  switch (fmt) {
    case 'CSV':
    case 'TXT':
      return inspectCsvOrTxt(
        decodeUtf8(bytes),
        fileName,
        bytes.byteLength,
        fileSha256,
        fmt,
        options?.delimiterOverride
      );
    case 'JSON':
      return inspectJson(decodeUtf8(bytes), fileName, bytes.byteLength, fileSha256);
    case 'ZIP':
      return inspectZipArchive(bytes, fileName, fileSha256, options?.selectedContainerItem);
    case 'XLSX':
      return inspectXlsxWorkbook(bytes, fileName, fileSha256, options?.selectedContainerItem);
    case 'HDF5':
      return inspectHdf5File(bytes, fileName, fileSha256, options?.selectedContainerItem);
    case 'MAT':
      return inspectMatFile(bytes, fileName, fileSha256, options?.selectedContainerItem);
    case 'NPY':
    case 'NPZ':
      return inspectNpyOrNpz(bytes, fileName, fileSha256, options?.selectedContainerItem);
  }
}
