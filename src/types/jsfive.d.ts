declare module 'jsfive' {
  export class Group {
    name: string;
    keys: string[];
    values: (Group | Dataset)[];
    attrs: Record<string, unknown>;
    get(path: string): Group | Dataset | null;
    visit(fn: (name: string) => unknown): unknown;
    visititems(fn: (name: string, obj: Group | Dataset) => unknown): unknown;
  }

  export class File extends Group {
    constructor(buffer: ArrayBuffer, filename?: string);
    filename: string;
    mode: string;
  }

  export class Dataset {
    name: string;
    shape: number[];
    dtype: string;
    attrs: Record<string, unknown>;
    fillvalue: unknown;
    value: ArrayLike<number | string> | unknown;
  }

  export const Filters: Record<string, unknown>;
}
