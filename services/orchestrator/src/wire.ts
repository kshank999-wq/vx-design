/**
 * What the desktop worker and the gateway send each other: JSON, with Sets, Maps and bytes kept as such.
 */
export function encode(v: unknown): string {
  return JSON.stringify(v, (_k, x) => {
    if (x instanceof Set) return { $set: [...x] };
    if (x instanceof Map) return { $map: [...x.entries()] };
    if (x instanceof Uint8Array) return { $bytes: Buffer.from(x).toString("base64") };
    return x;
  });
}

export function decode<T = unknown>(s: string): T {
  return JSON.parse(s, (_k, x) => {
    if (x && typeof x === "object" && !Array.isArray(x)) {
      if (Array.isArray(x.$set) && Object.keys(x).length === 1) return new Set(x.$set);
      if (Array.isArray(x.$map) && Object.keys(x).length === 1) return new Map(x.$map);
      if (typeof x.$bytes === "string" && Object.keys(x).length === 1) return new Uint8Array(Buffer.from(x.$bytes, "base64"));
    }
    return x;
  }) as T;
}

/** The models a desktop worker may ask for (the gateway refuses others). */
export const REMOTE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
