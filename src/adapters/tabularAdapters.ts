/**
 * Adaptateurs tabulaires et texte pour AETHER-Q : CSV, JSON (standard, objet metadata/data, JSON Lines) et TXT.
 * Aucun taux d'échantillonnage ni unité n'est jamais deviné s'il est absent des métadonnées.
 */

import { ParsedColumnInfo, ParsedTablePreview, SupportedFormat } from '../types';

const MAX_PARSED_ROWS = 100_000;

export function detectFormatFromName(fileName: string): SupportedFormat | null {
  const lower = fileName.toLowerCase().trim();
  if (lower.endsWith('.csv')) return 'CSV';
  if (lower.endsWith('.json') || lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) return 'JSON';
  if (lower.endsWith('.txt') || lower.endsWith('.dat') || lower.endsWith('.tsv')) return 'TXT';
  if (lower.endsWith('.zip')) return 'ZIP';
  if (lower.endsWith('.h5') || lower.endsWith('.hdf5') || lower.endsWith('.he5')) return 'HDF5';
  if (lower.endsWith('.mat')) return 'MAT';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'XLSX';
  if (lower.endsWith('.npy')) return 'NPY';
  if (lower.endsWith('.npz')) return 'NPZ';
  return null;
}

export function inferColumns(rows: Record<string, string | number | null>[]): ParsedColumnInfo[] {
  if (rows.length === 0) return [];
  const colNames = Object.keys(rows[0]);
  return colNames.map((name) => {
    let nonNullCount = 0;
    let finiteNumericCount = 0;
    let stringCount = 0;
    const sampleValues: (string | number | null)[] = [];

    for (let i = 0; i < rows.length; i++) {
      const val = rows[i][name];
      if (i < 6) sampleValues.push(val ?? null);
      if (val !== null && val !== undefined && val !== '') {
        nonNullCount++;
        if (typeof val === 'number') {
          if (Number.isFinite(val)) finiteNumericCount++;
        } else {
          const parsed = Number(val);
          if (Number.isFinite(parsed) && String(val).trim() !== '') {
            finiteNumericCount++;
          } else {
            stringCount++;
          }
        }
      }
    }

    let inferredType: 'number' | 'string' | 'mixed' = 'string';
    if (finiteNumericCount > 0 && stringCount === 0) {
      inferredType = 'number';
    } else if (finiteNumericCount > 0 && stringCount > 0) {
      inferredType = 'mixed';
    }

    return {
      name,
      inferredType,
      nonNullCount,
      finiteNumericCount,
      sampleValues,
    };
  });
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  if (delimiter === 'whitespace') {
    return line.trim().split(/\s+/).filter((s) => s.length > 0);
  }
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function detectDelimiter(sampleLines: string[]): string {
  const candidates = [',', ';', '\t', '|'];
  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((l) => splitDelimitedLine(l, delim).length);
    const minCols = Math.min(...counts);
    const maxCols = Math.max(...counts);
    if (minCols > 1 && minCols === maxCols) {
      return delim;
    }
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    const score = avg > 1 ? avg - (maxCols - minCols) * 0.5 : 0;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  if (bestScore <= 1) {
    // Vérifier séparation par espaces multiples
    const wsCounts = sampleLines.map((l) => splitDelimitedLine(l, 'whitespace').length);
    if (Math.min(...wsCounts) > 1) return 'whitespace';
  }
  return bestDelim;
}

function parseCellValue(raw: string): string | number | null {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'none') {
    return null;
  }
  if (/^(nan|inf|-inf|\+inf|infinity|-infinity)$/i.test(trimmed)) {
    return Number(trimmed.replace(/inf$/i, 'Infinity'));
  }
  const num = Number(trimmed);
  if (Number.isFinite(num) && trimmed !== '') {
    return num;
  }
  return trimmed;
}

export function inspectCsvOrTxt(
  rawText: string,
  fileName: string,
  fileSizeBytes: number,
  fileSha256: string,
  format: 'CSV' | 'TXT',
  delimiterOverride?: string
): ParsedTablePreview {
  const warnings: string[] = [];
  const comments: string[] = [];
  const lines = rawText.split(/\r?\n/);
  const dataLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.startsWith('%')) {
      comments.push(trimmed);
      continue;
    }
    dataLines.push(trimmed);
  }

  if (dataLines.length === 0) {
    return {
      format,
      fileName,
      fileSizeBytes,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints: { comments },
      warnings,
      error: 'Aucune ligne de données détectée dans le fichier texte/CSV.',
    };
  }

  // Cas particulier : une seule ligne ou flux de nombres séparés par virgules/espaces sans en-tête
  if (dataLines.length <= 3 && !delimiterOverride) {
    const singleTokens = rawText
      .split(/[\r\n,;|\s]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && !t.startsWith('#') && !t.startsWith('%'));
    const allNumeric =
      singleTokens.length >= 10 && singleTokens.every((tok) => Number.isFinite(Number(tok)));
    if (allNumeric) {
      const limited = singleTokens.slice(0, MAX_PARSED_ROWS);
      if (singleTokens.length > MAX_PARSED_ROWS) {
        warnings.push(`Flux tronqué à ${MAX_PARSED_ROWS} échantillons pour préserver la mémoire navigateur.`);
      }
      const rows = limited.map((tok) => ({ value: Number(tok) }));
      return {
        format,
        fileName,
        fileSizeBytes,
        fileSha256,
        containerSelectionRequired: false,
        containerItems: [],
        selectedContainerItem: null,
        columns: inferColumns(rows),
        previewRows: rows.slice(0, 10),
        allRows: rows,
        totalRowCount: rows.length,
        detectedDelimiter: ',',
        metadataHints: { comments, detectedSingleSeries: true },
        warnings,
      };
    }
  }

  const delimiter =
    delimiterOverride && delimiterOverride !== 'auto'
      ? delimiterOverride
      : detectDelimiter(dataLines.slice(0, 12));

  const firstTokens = splitDelimitedLine(dataLines[0], delimiter);
  const firstRowIsHeader = firstTokens.some((tok) => {
    const trimmed = tok.trim();
    if (!trimmed) return false;
    return !Number.isFinite(Number(trimmed)) && !/^(nan|inf|-inf)$/i.test(trimmed);
  });

  const headers = firstRowIsHeader
    ? firstTokens.map((h, idx) => h.replace(/^"|"$/g, '').trim() || `col_${idx}`)
    : firstTokens.map((_, idx) => (firstTokens.length === 1 ? 'value' : `col_${idx}`));

  const startIdx = firstRowIsHeader ? 1 : 0;
  const rows: Record<string, string | number | null>[] = [];

  for (let i = startIdx; i < dataLines.length; i++) {
    if (rows.length >= MAX_PARSED_ROWS) {
      warnings.push(
        `Aperçu et extraction bornés à ${MAX_PARSED_ROWS} lignes (total brut : ${dataLines.length - startIdx} lignes).`
      );
      break;
    }
    const cells = splitDelimitedLine(dataLines[i], delimiter);
    if (cells.length === 0) continue;
    const row: Record<string, string | number | null> = {};
    for (let c = 0; c < headers.length; c++) {
      row[headers[c]] = c < cells.length ? parseCellValue(cells[c]) : null;
    }
    rows.push(row);
  }

  const columns = inferColumns(rows);
  return {
    format,
    fileName,
    fileSizeBytes,
    fileSha256,
    containerSelectionRequired: false,
    containerItems: [],
    selectedContainerItem: null,
    columns,
    previewRows: rows.slice(0, 10),
    allRows: rows,
    totalRowCount: rows.length,
    detectedDelimiter: delimiter,
    metadataHints: { comments, hasHeaderRow: firstRowIsHeader },
    warnings,
  };
}

export function inspectJson(
  rawText: string,
  fileName: string,
  fileSizeBytes: number,
  fileSha256: string
): ParsedTablePreview {
  const warnings: string[] = [];
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      format: 'JSON',
      fileName,
      fileSizeBytes,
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
      error: 'Fichier JSON vide.',
    };
  }

  let parsed: unknown;
  let isJsonLines = false;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Tentative JSON Lines (.jsonl / .ndjson)
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) {
      try {
        parsed = lines.slice(0, MAX_PARSED_ROWS).map((line) => JSON.parse(line));
        isJsonLines = true;
      } catch (err) {
        return {
          format: 'JSON',
          fileName,
          fileSizeBytes,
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
          error: `JSON invalide : ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  }

  let rows: Record<string, string | number | null>[] = [];
  const metadataHints: Record<string, unknown> = { isJsonLines };

  const normalizeRowObject = (obj: Record<string, unknown>): Record<string, string | number | null> => {
    const out: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'number' || typeof v === 'string') {
        out[k] = v;
      } else if (v === null || v === undefined) {
        out[k] = null;
      } else {
        out[k] = JSON.stringify(v);
      }
    }
    return out;
  };

  if (Array.isArray(parsed)) {
    const sliced = parsed.slice(0, MAX_PARSED_ROWS);
    if (parsed.length > MAX_PARSED_ROWS) {
      warnings.push(`Tableau JSON borné à ${MAX_PARSED_ROWS} entrées.`);
    }
    if (sliced.length > 0 && typeof sliced[0] === 'number') {
      rows = sliced.map((v) => ({ value: typeof v === 'number' ? v : Number(v) }));
    } else if (sliced.length > 0 && sliced[0] && typeof sliced[0] === 'object' && !Array.isArray(sliced[0])) {
      rows = sliced.map((item) => normalizeRowObject(item as Record<string, unknown>));
    } else if (sliced.length > 0 && Array.isArray(sliced[0])) {
      const width = (sliced[0] as unknown[]).length;
      rows = sliced.map((arr) => {
        const row: Record<string, string | number | null> = {};
        for (let c = 0; c < width; c++) {
          const val = (arr as unknown[])[c];
          row[`col_${c}`] = typeof val === 'number' || typeof val === 'string' ? val : null;
        }
        return row;
      });
    }
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (record.metadata && typeof record.metadata === 'object') {
      metadataHints.metadata = record.metadata;
    }
    // Conserver autres champs scalaires comme indices de métadonnées
    for (const [k, v] of Object.entries(record)) {
      if (
        typeof v === 'string' ||
        typeof v === 'number' ||
        typeof v === 'boolean'
      ) {
        metadataHints[k] = v;
      }
    }

    const arrayPayload =
      (Array.isArray(record.rows) && record.rows) ||
      (Array.isArray(record.data) && record.data) ||
      (Array.isArray(record.series) && record.series) ||
      (Array.isArray(record.values) && record.values) ||
      (Array.isArray(record.signal) && record.signal) ||
      null;

    if (arrayPayload) {
      const sliced = arrayPayload.slice(0, MAX_PARSED_ROWS);
      if (sliced.length > 0 && typeof sliced[0] === 'number') {
        rows = sliced.map((v) => ({ value: typeof v === 'number' ? v : Number(v) }));
      } else if (sliced.length > 0 && sliced[0] && typeof sliced[0] === 'object') {
        rows = sliced.map((item) => normalizeRowObject(item as Record<string, unknown>));
      }
    } else {
      // Colonnes parallèles sous forme d'objet { time: [...], I: [...], Q: [...] }
      const arrayCols = Object.entries(record).filter(
        ([, v]) => Array.isArray(v) && v.length > 0 && typeof v[0] !== 'object'
      ) as [string, (number | string | null)[]][];
      if (arrayCols.length > 0) {
        const len = Math.min(MAX_PARSED_ROWS, Math.min(...arrayCols.map(([, arr]) => arr.length)));
        for (let i = 0; i < len; i++) {
          const row: Record<string, string | number | null> = {};
          for (const [colName, arr] of arrayCols) {
            const val = arr[i];
            row[colName] = typeof val === 'number' || typeof val === 'string' ? val : null;
          }
          rows.push(row);
        }
      }
    }
  }

  if (rows.length === 0) {
    return {
      format: 'JSON',
      fileName,
      fileSizeBytes,
      fileSha256,
      containerSelectionRequired: false,
      containerItems: [],
      selectedContainerItem: null,
      columns: [],
      previewRows: [],
      allRows: [],
      totalRowCount: 0,
      metadataHints,
      warnings,
      error: 'Structure JSON non reconnue ou vide (attendu : tableau, {metadata, data}, colonnes parallèles ou JSON Lines).',
    };
  }

  return {
    format: 'JSON',
    fileName,
    fileSizeBytes,
    fileSha256,
    containerSelectionRequired: false,
    containerItems: [],
    selectedContainerItem: null,
    columns: inferColumns(rows),
    previewRows: rows.slice(0, 10),
    allRows: rows,
    totalRowCount: rows.length,
    metadataHints,
    warnings,
  };
}
