/**
 * Point d'entrée unifié des adaptateurs multi-formats AETHER-Q.
 */

import { ParsedTablePreview } from '../types';
import { computeSha256Hex } from './sha256';
import { InspectFileOptions, inspectBytesByFormat } from './binaryAdapters';

export * from './sha256';
export * from './tabularAdapters';
export * from './binaryAdapters';
export * from './normalizeDataset';

export async function inspectUploadedBuffer(
  bytes: Uint8Array,
  fileName: string,
  options?: InspectFileOptions
): Promise<ParsedTablePreview> {
  const sha256 = await computeSha256Hex(bytes);
  return inspectBytesByFormat(bytes, fileName, sha256, options?.formatOverride, options);
}
