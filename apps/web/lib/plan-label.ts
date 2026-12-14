/**
 * A plan version's name as people see it: "v12", or "v12B" for an addendum (the way forward written when the design
 * stalled on v12). The version number stays the order of versions; the label only changes how an addendum is named.
 */
export const planName = (p: { version: number; label?: string | null }) => `v${p.label ?? p.version}`;
