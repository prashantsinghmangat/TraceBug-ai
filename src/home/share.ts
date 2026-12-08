// ── Home: Share TraceBug and the getting-started checklist (ADR 011, Phase 6) ──
// Share = spread TraceBug, not reports: plain share URLs (no SDK, no
// permission, nothing sent by TraceBug). The checklist is worked out from
// local state only and never reported anywhere.

export const SITE_URL = "https://tracebug.dev/";
export const SHARE_TEXT =
  "TraceBug captures a bug with its console, network and steps, and hands it to your AI coding agent. Free, and nothing is uploaded.";

export type ShareChannel = "whatsapp" | "linkedin" | "x" | "email";

export const SHARE_CHANNELS: readonly { id: ShareChannel; label: string }[] = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "x", label: "X" },
  { id: "email", label: "Email" },
];

/** The link people land on, tagged so store/site stats can tell where it came from. */
export function shareLink(channel: ShareChannel | "copy"): string {
  return `${SITE_URL}?ref=home-share&utm_source=${channel}`;
}

export function shareUrl(channel: ShareChannel): string {
  const link = shareLink(channel);
  const e = encodeURIComponent;
  switch (channel) {
    case "whatsapp": return `https://wa.me/?text=${e(`${SHARE_TEXT} ${link}`)}`;
    case "linkedin": return `https://www.linkedin.com/sharing/share-offsite/?url=${e(link)}`;
    case "x": return `https://x.com/intent/post?text=${e(SHARE_TEXT)}&url=${e(link)}`;
    case "email": return `mailto:?subject=${e("A bug-capture tool you might like")}&body=${e(`${SHARE_TEXT}\n\n${link}`)}`;
  }
}

// ── Checklist ───────────────────────────────────────────────────────────────
export interface ChecklistFlags { agentCopied?: boolean; shared?: boolean; dismissed?: boolean }

export interface ChecklistInput {
  tickets: number;
  auditsRun: boolean;
  githubConnected: boolean;
  flags: ChecklistFlags;
}

export interface ChecklistStep { id: string; label: string; done: boolean; href: string }

export function checklistSteps(i: ChecklistInput, demoUrl: string): ChecklistStep[] {
  return [
    { id: "install", label: "Install TraceBug", done: true, href: "" },
    { id: "ticket", label: "Save a ticket", done: i.tickets > 0, href: demoUrl },
    { id: "audit", label: "Run a Site Audit", done: i.auditsRun, href: "#audits" },
    { id: "github", label: "Connect GitHub", done: i.githubConnected, href: "#connections" },
    { id: "agent", label: "Set up your AI agent", done: !!i.flags.agentCopied, href: "#connections" },
    { id: "share", label: "Share TraceBug", done: !!i.flags.shared, href: "#share" },
  ];
}

/** Shown until dismissed or finished. */
export function showChecklist(steps: ChecklistStep[], flags: ChecklistFlags): boolean {
  return !flags.dismissed && steps.some((s) => !s.done);
}
