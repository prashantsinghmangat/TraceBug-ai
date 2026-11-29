// ── Spacing hints for an inspected element ────────────────────────────────
// Two layout mistakes that are hard to see and easy to name:
//   - stacked spacing: nested boxes each add padding/margin on the same side,
//     so a 16px gap becomes 40px ("left: 40px = 24px padding (.card) + 16px
//     padding (.profile)");
//   - clipped content: the element sticks out of an ancestor with
//     overflow: hidden/clip, so part of it is cut off.
// Worded as hints, never errors: margin collapsing and intentional design
// can make either one correct.

type Side = "top" | "right" | "bottom" | "left";
const SIDES: Side[] = ["top", "right", "bottom", "left"];
type Sides = Record<Side, number>;

export interface BoxInfo {
  label: string;
  /** Border-box rect (getBoundingClientRect). */
  rect: Sides;
  padding: Sides;
  margin: Sides;
  border: Sides;
  overflowX: string;
  overflowY: string;
}

const STACK_LEVELS = 3;   // ancestors checked for stacked spacing
const CLIP_LEVELS = 6;    // ancestors checked for clipping
const MIN_TOTAL = 24;     // px; below this, stacked spacing is rarely a bug
const MIN_PART = 4;       // px; a button's 1px padding isn't "stacking"
const FLUSH = 1.5;        // px tolerance for "touching the parent's edge"
const MAX_HINTS = 3;

const outward = (s: Side) => (s === "top" || s === "left" ? -1 : 1);
const px = (n: number) => `${Math.round(n)}px`;

interface Part { px: number; kind: "padding" | "margin"; label: string; box: number }

/** Pure: hints for chain[0] given its ancestors chain[1..]. Exported for tests. */
export function computeSpacingHints(chain: BoxInfo[]): string[] {
  const hints: string[] = [];
  if (chain.length === 0) return hints;
  const el = chain[0];

  // Stacked spacing, per side; identical stacks on several sides merge.
  const bySignature = new Map<string, { sides: Side[]; text: string }>();
  for (const s of SIDES) {
    const parts: Part[] = [];
    if (el.padding[s] >= MIN_PART) parts.push({ px: el.padding[s], kind: "padding", label: el.label, box: 0 });
    for (let k = 1; k <= STACK_LEVELS && k < chain.length; k++) {
      const child = chain[k - 1];
      const parent = chain[k];
      const childEdge = child.rect[s] + outward(s) * child.margin[s];
      const parentContent = parent.rect[s] - outward(s) * (parent.border[s] + parent.padding[s]);
      if (Math.abs(childEdge - parentContent) > FLUSH) break;
      // Equal left/right margins are centring (margin: auto, mx-auto), not
      // spacing someone added: the box floats free of its parent on that
      // side, so nothing beyond it stacks.
      // (Computed styles give auto margins as px, so "equal and large" is the
      // tell; a deliberate `margin: 8px` all round still counts.)
      const centred = (s === "left" || s === "right") && child.margin[s] >= MIN_TOTAL &&
        Math.abs(child.margin.left - child.margin.right) <= 1;
      if (centred) break;
      if (child.margin[s] >= MIN_PART) parts.push({ px: child.margin[s], kind: "margin", label: child.label, box: k - 1 });
      if (parent.padding[s] >= MIN_PART) parts.push({ px: parent.padding[s], kind: "padding", label: parent.label, box: k });
    }
    const boxes = new Set(parts.map((p) => p.box));
    const total = parts.reduce((t, p) => t + p.px, 0);
    if (parts.length < 2 || boxes.size < 2 || total < MIN_TOTAL) continue;
    const text = `${px(total)} = ${parts.map((p) => `${px(p.px)} ${p.kind} (${p.label})`).join(" + ")}`;
    const entry = bySignature.get(text);
    if (entry) entry.sides.push(s);
    else bySignature.set(text, { sides: [s], text });
  }
  for (const { sides, text } of bySignature.values()) {
    hints.push(`stacked spacing on ${sides.join(" + ")}: ${text}`);
  }

  // Clipped: the first ancestor that hides overflow and cuts the element.
  for (let k = 1; k <= CLIP_LEVELS && k < chain.length; k++) {
    const a = chain[k];
    const clipX = /hidden|clip/.test(a.overflowX);
    const clipY = /hidden|clip/.test(a.overflowY);
    if (!clipX && !clipY) continue;
    let worst: { side: Side; by: number } | null = null;
    for (const s of SIDES) {
      if ((s === "left" || s === "right") ? !clipX : !clipY) continue;
      const edge = a.rect[s] - outward(s) * a.border[s]; // padding-box edge
      const by = (el.rect[s] - edge) * outward(s);
      if (by > 1 && (!worst || by > worst.by)) worst = { side: s, by };
    }
    if (worst) {
      const ov = worst.side === "left" || worst.side === "right" ? a.overflowX : a.overflowY;
      hints.push(`cut off: extends ${px(worst.by)} past the ${worst.side} edge of ${a.label} (overflow: ${ov})`);
      break;
    }
  }

  return hints.slice(0, MAX_HINTS);
}

/** Short label for a box: tag plus #id or first class. */
function labelOf(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (el.id) return `${tag}#${el.id}`.slice(0, 40);
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className.trim().split(/\s+/)[0] : "";
  return (cls ? `${tag}.${cls}` : tag).slice(0, 40);
}

function boxInfo(el: Element): BoxInfo {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const side = (prefix: string, suffix = "") => {
    const o = {} as Sides;
    for (const s of SIDES) {
      const key = `${prefix}${s[0].toUpperCase()}${s.slice(1)}${suffix}` as keyof CSSStyleDeclaration;
      o[s] = parseFloat(String(cs[key] ?? "0")) || 0;
    }
    return o;
  };
  return {
    label: labelOf(el),
    rect: { top: r.top, right: r.right, bottom: r.bottom, left: r.left },
    padding: side("padding"),
    margin: side("margin"),
    border: side("border", "Width"),
    overflowX: cs.overflowX || cs.overflow || "visible",
    overflowY: cs.overflowY || cs.overflow || "visible",
  };
}

/** Spacing hints for a live element; [] when there is nothing to say. */
export function spacingHints(el: Element): string[] {
  try {
    const chain: BoxInfo[] = [boxInfo(el)];
    let node = el.parentElement;
    for (let i = 0; node && i < CLIP_LEVELS; i++, node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      chain.push(boxInfo(node));
    }
    return computeSpacingHints(chain);
  } catch {
    return [];
  }
}
