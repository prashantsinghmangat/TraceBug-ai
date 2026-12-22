// What to call a captured field in steps, titles and timelines: what the page calls it (its
// <label>, captured as `label`), then its name or id attribute. Testbed D2 (2026-12-20).

export interface NamedField {
  label?: string;
  name?: string;
  id?: string;
}

export function fieldName(el: NamedField | null | undefined, fallback = "field"): string {
  return el?.label || el?.name || el?.id || fallback;
}
