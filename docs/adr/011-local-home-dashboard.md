# ADR 011 — Home: a local dashboard, with saved tickets in the extension's storage

**Status:** Accepted 2026-12-01 (owner). Targeted at v2.0. Builds on ADR 001 (no backend),
008 (draft: the extension owns the session), 009 (free account for Site Audit only).

## Context

Users want one place to see what they captured, what is connected, how much room is left and their settings,
the way cloud tools like Jam show it. TraceBug has no such place. Saved tickets live in the **host page's
`localStorage`** (`tracebug_sessions`, `src/storage.ts`), one pile per website, so:

- the toolbar's Saved Tickets popover only shows the current site's tickets, and an extension page cannot read
  any of them;
- the ~5 MB quota is shared with the host site, which is why video is never saved and why writes can fail
  earlier than the meter says (`docs/ticket-flow.md`, "Known limitation");
- a ticket is readable by any script on the site it was taken on.

Cloud dashboards solve this with a server. ADR 001 rules that out, and the privacy promise is the product.

## Decision

1. **Home is an extension page (`home.html`), one per install.** It shows what *this browser profile* captured
   and saved: Captures, Site Audits, Connections, Usage, Account, Settings, Share TraceBug. There is no cloud
   library, no sync across devices, no team workspace, no invites and no hosted share links.
2. **Saved tickets move to IndexedDB in the extension's own origin.** The service worker is the only writer.
   `src/storage.ts` gets a second engine behind its current interface: `localStorage` stays for the npm SDK, the
   extension uses the worker. The invariants in `docs/ticket-flow.md` and `tests/storage.test.ts` must pass
   against both engines. This is the storage half of ADR 008, done once; the event sink (collectors posting to the
   worker, `allFrames`) stays in ADR 008 and lands after 2.0.
3. **Migration happens one site at a time and never loses a ticket.** On the first page load of a site after the
   update, the content script hands that site's saved tickets to the worker. The local copy is removed only after
   the worker confirms a verified write. Any failure leaves the local copy where it was. Tickets on sites the user
   never opens again stay there, and Home says so.
4. **Only extension pages can read across sites.** The page bridge (MAIN world → content script → worker) may save
   tickets and list or read the tickets **of its own origin**, taken from `sender`, never from the message. Verbs
   that list every site, delete in bulk or export across sites are accepted only from extension pages, following
   ADR 010 §4. A hostile page must not be able to read another site's tickets through TraceBug.
5. **Video may be saved with a ticket**, under a per-ticket cap (proposed 25 MB) that the Usage view shows. Video
   is written to IndexedDB from the extension page that holds it (the offscreen recorder), not pushed through
   runtime messages.
6. **Sign-in stays optional and narrow.** Home's Account section reuses the ADR 009 email-code flow. It lifts the
   Site Audit limit and nothing else. Capture, tickets, video, export and MCP never need an account.
7. **"Share" means sharing TraceBug**, with plain share links (WhatsApp, LinkedIn, X, email, copy) carrying
   `?ref=home-share`. Reports are shared as today: the `.html` file, a GitHub issue, Copy for agent, MCP.
8. **No telemetry.** The getting-started checklist and the Connections status are worked out from local state.
   Home does not claim an AI agent is "connected": stdio MCP reads files from disk, which the extension cannot see.
   It shows setup steps and a test to run in the agent instead.

## Consequences

- One list of everything saved in this browser, from every site, readable offline. Exports, the MCP server and the
  `.html` format (ADR 002) do not change.
- Saved tickets stop being readable by the host site, and stop competing with it for quota. The "Known
  limitation" in `docs/ticket-flow.md` goes away; that doc's storage section is rewritten in the release.
- **Cost:** a second storage engine and a migration path to test, on Chrome and Firefox 128+ (extension-origin
  IndexedDB works on both; verify the Firefox event-page background separately).
- **Cost:** tickets saved before 2.0 on sites the user never revisits are not in Home. Accepted, and said in Home.
- **Risk:** the page bridge becomes a way to reach extension storage. Rule 4 is the guard, with an e2e that tries
  to read site B's tickets from site A and must fail.
- No new manifest permission: `storage` and `unlimitedStorage` are already declared.
- `options.html` becomes a redirect to `home.html#settings`, so the browser's Options link keeps working.
- ADR 001 holds: no server is added. The only network calls are the ones that already exist (ADR 009 sign-in,
  ADR 010 tracker APIs).

## Alternatives rejected

- **A hosted dashboard on tracebug.dev.** Needs the session data on a server — what ADR 001 exists to prevent.
- **Home reads each site's `localStorage` through content scripts on demand.** Only works for sites open in a tab,
  and keeps the quota and page-readability problems.
- **`chrome.storage.local` instead of IndexedDB.** JSON only (no Blob for video or screenshots), and every write
  serialises the value; IndexedDB stores Blobs and indexes by site and date.
- **Do the full ADR 008 event sink in 2.0 too.** Same seam, but far more risk (frames, batching, worker kills).
  Storage first, event sink on top of it in 2.1.
