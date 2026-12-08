// ── The common tracker interface (ADR 010) ──────────────────────────────────
// One shape for every issue tracker, so the confirm window's Create panel and
// the worker never special-case a vendor:
//
//   listContainers  → repos / teams / projects the credential can see
//   listFields      → labels, assignees, … for one container
//   createIssue     → { url, ref }
//
// Every function takes a ResolvedAuth (from auth-store.ts) and runs in the
// service worker. What goes back to the window is display data only.
// ─────────────────────────────────────────────────────────────────────────────

import type { CreateIssueResult, IssueAttachment, IssueContent } from "./api";
import { capProviderBody, friendlyStatus, isGitHubPageUrl, isSendId, issueMarkerComment, parseJsonOrThrow, postGitHubIssue, postLinearIssue, PROVIDER_BODY_LIMITS, ProviderHttpError, throwIfGitHubSpecial } from "./api";
import type { IssueTracker, LegacyIntegrations, ResolvedAuth } from "./auth-store";
import type { OAuthSpec } from "./oauth";
import { GITHUB_APP_INSTALL_URL, OAUTH_CLIENTS, hasOAuthClient } from "./oauth-clients";

export interface Container {
  /** What the API takes: "owner/repo", a team id, … */
  id: string;
  /** What the person picks from. */
  label: string;
  /** e.g. "private". */
  detail?: string;
  /** Listed but can't take issues ("Archived", "Issues are turned off"). */
  unavailable?: string;
}

export interface FieldOption {
  id: string;
  label: string;
  /** GitHub's label colour, six hex digits (display only). */
  color?: string;
}

export interface FieldSpec {
  key: string;
  label: string;
  /** "text": typed by the user (Jira labels), no options. */
  kind: "multi" | "single" | "text";
  options: FieldOption[];
  /** One sentence shown under the field. */
  note?: string;
  /** A single pick that can't be left empty (Jira's issue type). */
  required?: boolean;
}

export type FieldValues = Record<string, string | string[]>;

export interface ConnectSpec {
  flow: "device" | "pkce";
  spec: OAuthSpec;
  /** Optional host permissions the sign-in needs, requested on Connect. */
  hosts: string[];
}

export interface TrackerAdapter {
  id: IssueTracker;
  label: string;
  /** What "container" means here, for the picker's label. */
  containerNoun: string;
  /** Host permissions the API calls need. */
  apiHosts: string[];
  /** Where a signed-in user adds more containers (e.g. the GitHub App's install page). */
  manageUrl?: string;
  /** Built from oauth-clients.ts; null until the owner registers the app. */
  connect(): ConnectSpec | null;
  whoAmI(auth: ResolvedAuth, signal?: AbortSignal): Promise<string>;
  listContainers(auth: ResolvedAuth, signal?: AbortSignal): Promise<Container[]>;
  /** A GitHub App sign-in: is the app installed anywhere this user can see?
   *  Decides whether the sign-in window goes on to the install page. */
  hasInstallation?(auth: ResolvedAuth, signal?: AbortSignal): Promise<boolean>;
  listFields(auth: ResolvedAuth, container: string, signal?: AbortSignal): Promise<FieldSpec[]>;
  createIssue(
    auth: ResolvedAuth,
    container: string,
    values: FieldValues,
    content: IssueContent,
    signal?: AbortSignal,
  ): Promise<CreateIssueResult>;
  /** The issue an earlier attempt of this send filed, if any — how a retry
   *  after an unclear failure avoids filing a duplicate. `since` is when the
   *  first attempt started (ms). Absent for a tracker that can't look it up. */
  findFiledIssue?(
    auth: ResolvedAuth,
    container: string,
    sendId: string,
    since: number,
    signal?: AbortSignal,
  ): Promise<CreateIssueResult | null>;
}

/** Upper bound on what one picker lists — a search box, not an export. */
export const MAX_CONTAINERS = 500;
const MAX_LABELS = 300;
const MAX_PEOPLE = 300;
/** Installations walked for repos. A user in more orgs than this can type the repo. */
const MAX_INSTALLATIONS = 20;

function asList(v: string | string[] | undefined): string[] {
  if (Array.isArray(v)) return v.filter((s) => typeof s === "string" && s);
  return typeof v === "string" && v ? [v] : [];
}

// ── GitHub ────────────────────────────────────────────────────────────────

const GH_API = "https://api.github.com";

function ghHeaders(auth: ResolvedAuth): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${auth.token}`,
    "x-github-api-version": "2022-11-28",
  };
}

/** `Link: <…?page=2>; rel="next"` → the next URL, if any. */
export function nextLink(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(",")) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (m) return m[1];
  }
  return null;
}

/** Organisations GitHub left out of a list until the token is SSO-authorised. */
export interface SsoNotes { orgIds: Set<number> }

/**
 * Every GitHub API call: SSO and rate-limit answers become their own errors
 * (api.ts githubSpecialError), and "X-GitHub-SSO: partial-results;
 * organizations=1,2" on a list is noted rather than lost.
 */
async function ghFetch(auth: ResolvedAuth, url: string, signal?: AbortSignal, notes?: SsoNotes): Promise<Response> {
  // no-store: GitHub marks its answers cacheable for 60 s, so the browser
  // would hand back the "no installations" list from just before an install
  // (and Refresh would change nothing for a minute).
  const res = await fetch(url, { headers: ghHeaders(auth), signal, cache: "no-store" });
  await throwIfGitHubSpecial(res);
  const sso = res.headers.get("x-github-sso") || "";
  if (notes && /^\s*partial-results/i.test(sso)) {
    const m = /organizations=([\d,\s]+)/i.exec(sso);
    if (m) m[1].split(",").map((x) => Number(x.trim())).filter((n) => n > 0).forEach((n) => notes.orgIds.add(n));
  }
  return res;
}

/**
 * Follow GitHub's pagination. `key` names the array inside an object response
 * (`/user/installations` answers `{ installations: [...] }`); without it the
 * response itself is the array.
 */
async function ghPages<T>(
  auth: ResolvedAuth,
  first: string,
  max: number,
  signal?: AbortSignal,
  key?: string,
  notes?: SsoNotes,
): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = first;
  while (url && out.length < max) {
    // Only ever follow links back to the API host: a Link header is data.
    if (!url.startsWith(GH_API + "/")) break;
    const res = await ghFetch(auth, url, signal, notes);
    const data = (await parseJsonOrThrow(res, "GitHub", "tracker")) as unknown;
    const list = key && data && typeof data === "object" ? (data as Record<string, unknown>)[key] : data;
    if (!Array.isArray(list)) break;
    out.push(...(list as T[]));
    url = nextLink(res.headers.get("link"));
  }
  return out.slice(0, max);
}

type GhRepo = { full_name?: string; private?: boolean; archived?: boolean; has_issues?: boolean };

/** Repositories for the picker. Archived ones and ones with Issues turned off
 *  stay listed (so the user sees why) but are marked unavailable. */
function toContainers(repos: GhRepo[]): Container[] {
  const seen = new Set<string>();
  const out: Container[] = [];
  for (const r of repos) {
    if (typeof r.full_name !== "string" || seen.has(r.full_name)) continue;
    seen.add(r.full_name);
    const unavailable = r.archived ? "Archived" : r.has_issues === false ? "Issues are turned off" : undefined;
    out.push({ id: r.full_name, label: r.full_name, detail: r.private ? "private" : undefined, unavailable });
  }
  return out;
}

/** A list plus the SSO organisations that hid part of it. */
export type ContainerList = Container[] & { ssoPartial?: Array<{ org: string; url: string }> };

/** Organisation ids → "Authorise TraceBug for <org>" links (best effort, a few at most). */
async function ssoLinks(auth: ResolvedAuth, ids: Set<number>, signal?: AbortSignal): Promise<Array<{ org: string; url: string }>> {
  const out: Array<{ org: string; url: string }> = [];
  for (const id of Array.from(ids).slice(0, 5)) {
    let login = "";
    try {
      const res = await ghFetch(auth, `${GH_API}/organizations/${id}`, signal);
      const d = (await parseJsonOrThrow(res, "GitHub", "tracker")) as { login?: string };
      login = typeof d.login === "string" && /^[\w.-]+$/.test(d.login) ? d.login : "";
    } catch { /* still worth saying, without the name */ }
    const url = login ? `https://github.com/orgs/${login}/sso` : "https://github.com/settings/organizations";
    if (isGitHubPageUrl(url)) out.push({ org: login, url });
  }
  return out;
}

/** A list that may legitimately be refused (no push access → 403/404): empty, not an error. */
async function optionalList<T>(p: Promise<T[]>): Promise<T[]> {
  try {
    return await p;
  } catch (err) {
    const s = (err as { status?: number }).status;
    if (s === 403 || s === 404) return [];
    throw err;
  }
}

export const github: TrackerAdapter = {
  id: "github",
  label: "GitHub",
  containerNoun: "Repository",
  apiHosts: ["https://api.github.com/*"],
  manageUrl: GITHUB_APP_INSTALL_URL,
  connect() {
    if (!hasOAuthClient("github")) return null;
    return {
      flow: "device",
      // A GitHub App takes no scopes: its permissions are set on the app.
      spec: {
        label: "GitHub",
        clientId: OAUTH_CLIENTS.github,
        deviceCodeUrl: "https://github.com/login/device/code",
        tokenUrl: "https://github.com/login/oauth/access_token",
      },
      hosts: ["https://github.com/*", "https://api.github.com/*"],
    };
  },
  async whoAmI(auth, signal) {
    const res = await ghFetch(auth, `${GH_API}/user`, signal);
    const d = (await parseJsonOrThrow(res, "GitHub", "tracker")) as { login?: string };
    return d.login || "";
  },
  async hasInstallation(auth, signal) {
    const res = await ghFetch(auth, `${GH_API}/user/installations?per_page=1`, signal);
    const d = (await parseJsonOrThrow(res, "GitHub", "tracker")) as { total_count?: number; installations?: unknown[] };
    return (typeof d.total_count === "number" ? d.total_count : (d.installations || []).length) > 0;
  },
  async listContainers(auth, signal) {
    const notes: SsoNotes = { orgIds: new Set() };
    let list: ContainerList;
    if (auth.via === "oauth") {
      // A GitHub App sees only the repos the user installed it on, so list
      // those — /user/repos would offer repos the app cannot file into.
      const installs = await ghPages<{ id?: number }>(
        auth, `${GH_API}/user/installations?per_page=100`, MAX_INSTALLATIONS, signal, "installations", notes);
      const repos: GhRepo[] = [];
      for (const inst of installs) {
        if (typeof inst.id !== "number" || repos.length >= MAX_CONTAINERS) continue;
        repos.push(...await ghPages<GhRepo>(
          auth, `${GH_API}/user/installations/${inst.id}/repositories?per_page=100`,
          MAX_CONTAINERS - repos.length, signal, "repositories", notes));
      }
      list = toContainers(repos);
    } else {
      list = toContainers(await ghPages<GhRepo>(
        auth,
        `${GH_API}/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member`,
        MAX_CONTAINERS,
        signal,
        undefined,
        notes,
      ));
    }
    if (notes.orgIds.size) list.ssoPartial = await ssoLinks(auth, notes.orgIds, signal);
    return list;
  },
  async listFields(auth, container, signal) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(container)) return [];
    const base = `${GH_API}/repos/${container}`;
    const [labels, people, milestones, repo] = await Promise.all([
      ghPages<{ name?: string; color?: string }>(auth, `${base}/labels?per_page=100`, MAX_LABELS, signal),
      optionalList(ghPages<{ login?: string }>(auth, `${base}/assignees?per_page=100`, MAX_PEOPLE, signal)),
      optionalList(ghPages<{ number?: number; title?: string }>(
        auth, `${base}/milestones?state=open&per_page=100`, MAX_LABELS, signal)),
      // Only for its `permissions`: whether the warning below applies.
      ghFetch(auth, base, signal)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as Promise<{ permissions?: { push?: boolean } } | null>,
    ]);
    const fields: FieldSpec[] = [{
      key: "labels",
      label: "Labels",
      kind: "multi",
      options: labels.filter((l) => typeof l.name === "string").map((l) => (
        typeof l.color === "string" && /^[0-9a-f]{6}$/i.test(l.color) ? { id: l.name!, label: l.name!, color: l.color } : { id: l.name!, label: l.name! })),
    }];
    if (people.length) {
      fields.push({
        key: "assignee",
        label: "Assignee",
        kind: "single",
        options: people.filter((p) => typeof p.login === "string").map((p) => ({ id: p.login!, label: p.login! })),
      });
    }
    if (milestones.length) {
      fields.push({
        key: "milestone",
        label: "Milestone",
        kind: "single",
        options: milestones
          .filter((m) => typeof m.number === "number")
          .map((m) => ({ id: String(m.number), label: m.title || `#${m.number}` })),
      });
    }
    // Shown only when it applies: a known "no push access". Unknown → no note.
    if (repo && repo.permissions && repo.permissions.push === false) {
      fields[fields.length - 1].note =
        "You can't push to this repository, so GitHub will drop labels, assignees and milestones.";
    }
    return fields;
  },
  async createIssue(auth, container, values, content, signal) {
    const milestone = Number(asList(values.milestone)[0]);
    return postGitHubIssue({
      token: auth.token,
      repo: container,
      labels: asList(values.labels),
      assignees: asList(values.assignee).slice(0, 1),
      milestone: Number.isInteger(milestone) && milestone > 0 ? milestone : undefined,
    }, content, signal);
  },
  async findFiledIssue(auth, container, sendId, since, signal) {
    const mark = issueMarkerComment(sendId);
    if (!mark || !/^[\w.-]+\/[\w.-]+$/.test(container)) return null;
    // Only issues this user opened since just before the first attempt —
    // not the search API, whose index lags behind a fresh issue.
    const login = await github.whoAmI(auth, signal);
    if (!login) return null;
    const after = new Date(Math.max(0, since - 60_000)).toISOString();
    const res = await ghFetch(auth,
      `${GH_API}/repos/${container}/issues?creator=${encodeURIComponent(login)}&since=${encodeURIComponent(after)}` +
      `&state=all&sort=created&direction=desc&per_page=100`,
      signal);
    const list = (await parseJsonOrThrow(res, "GitHub", "tracker")) as unknown;
    if (!Array.isArray(list)) return null;
    const hit = list.find((i: { body?: unknown }) => typeof i.body === "string" && i.body.includes(mark)) as
      { html_url?: string; number?: number } | undefined;
    if (!hit || typeof hit.html_url !== "string") return null;
    return { provider: "github", ok: true, url: hit.html_url, ref: hit.number ? `#${hit.number}` : undefined };
  },
};

// ── Share via a secret Gist (competitor gap: share without a server) ────────
// The report's .html replay as a SECRET Gist in the user's own GitHub: a link
// they can paste anywhere, stored by GitHub under their account, not by
// TraceBug. Needs the "gist" scope (classic token) or the GitHub App's
// "Gists: write" account permission (owner: not granted yet); either missing
// answers 403/404, which gets its own sentence.

export const GIST_MAX_BYTES = 10 * 1024 * 1024;
const GIST_FILE_RE = /^tracebug-[\w.-]{1,100}\.html$/;

export class GistNotAllowedError extends ProviderHttpError {
  constructor(status: number, via: ResolvedAuth["via"]) {
    super(via === "oauth"
      ? "GitHub sign-in can't create Gists yet (the TraceBug App doesn't have the Gists permission). Use a classic token with the \"gist\" scope in Settings, or Export .html."
      : "This GitHub token can't create Gists: it needs the \"gist\" scope (a classic token). Fine-grained tokens can't create Gists.", status);
    this.name = "GistNotAllowedError";
  }
}

export async function createSecretGist(
  auth: ResolvedAuth,
  file: { filename: string; content: string; description: string },
  signal?: AbortSignal,
): Promise<{ url: string }> {
  if (!GIST_FILE_RE.test(file.filename)) throw new Error("That file name isn't one TraceBug makes.");
  if (new TextEncoder().encode(file.content).byteLength > GIST_MAX_BYTES) throw new Error("This report is too large for a Gist (over 10 MB). Export the .html instead.");
  const res = await fetch(`${GH_API}/gists`, {
    method: "POST",
    signal,
    headers: { ...ghHeaders(auth), "content-type": "application/json" },
    body: JSON.stringify({ public: false, description: file.description.slice(0, 250), files: { [file.filename]: { content: file.content } } }),
  });
  await throwIfGitHubSpecial(res);
  if (res.status === 403 || res.status === 404) throw new GistNotAllowedError(res.status, auth.via);
  const d = (await parseJsonOrThrow(res, "GitHub", "tracker")) as { html_url?: string };
  if (!isGitHubGistUrl(d.html_url)) throw new Error("GitHub didn't return the Gist's link.");
  return { url: d.html_url };
}

/** https://gist.github.com/… only: the link came over the network. */
export function isGitHubGistUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try { const u = new URL(url); return u.protocol === "https:" && u.hostname === "gist.github.com"; } catch { return false; }
}

// ── Linear ────────────────────────────────────────────────────────────────

/** Linear takes a personal API key verbatim, and an OAuth token as Bearer. */
function linearAuthHeader(auth: ResolvedAuth): string {
  return auth.via === "oauth" ? `Bearer ${auth.token}` : auth.token;
}

async function linearQuery<T>(auth: ResolvedAuth, query: string, signal?: AbortSignal, variables?: Record<string, unknown>): Promise<T> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: linearAuthHeader(auth) },
    body: JSON.stringify(variables ? { query, variables } : { query }),
  });
  const data = (await parseJsonOrThrow(res, "Linear", "tracker")) as { data?: T; errors?: Array<{ message?: string }> };
  if (Array.isArray(data.errors) && data.errors.length) {
    throw new Error(data.errors[0]?.message || "Linear rejected the request.");
  }
  return (data.data || {}) as T;
}

export const linear: TrackerAdapter = {
  id: "linear",
  label: "Linear",
  containerNoun: "Team",
  apiHosts: ["https://api.linear.app/*"],
  connect() {
    if (!hasOAuthClient("linear")) return null;
    return {
      flow: "pkce",
      spec: {
        label: "Linear",
        clientId: OAUTH_CLIENTS.linear,
        authorizeUrl: "https://linear.app/oauth/authorize",
        tokenUrl: "https://api.linear.app/oauth/token",
        scope: "read,write",
      },
      hosts: ["https://api.linear.app/*"],
    };
  },
  async whoAmI(auth, signal) {
    const d = await linearQuery<{ viewer?: { email?: string; name?: string } }>(auth, "query { viewer { name email } }", signal);
    return (d.viewer && (d.viewer.email || d.viewer.name)) || "";
  },
  async listContainers(auth, signal) {
    const d = await linearQuery<{ teams?: { nodes?: Array<{ id?: string; key?: string; name?: string }> } }>(
      auth, "query { teams(first: 250) { nodes { id key name } } }", signal);
    return ((d.teams && d.teams.nodes) || [])
      .filter((t) => typeof t.id === "string")
      .map((t) => ({ id: t.id!, label: t.name || t.key || t.id!, detail: t.key }));
  },
  async listFields(auth, container, signal) {
    if (!LINEAR_ID_RE.test(container)) return [];
    const d = await linearQuery<{
      team?: {
        members?: { nodes?: Array<{ id?: string; name?: string; displayName?: string; active?: boolean }> };
        projects?: { nodes?: Array<{ id?: string; name?: string; completedAt?: string | null; canceledAt?: string | null; archivedAt?: string | null }> };
      } | null;
      issueLabels?: { nodes?: Array<{ id?: string; name?: string }> };
    }>(auth,
      "query($team: String!) { team(id: $team) {" +
      " members(first: 250) { nodes { id name displayName active } }" +
      " projects(first: 100) { nodes { id name completedAt canceledAt archivedAt } } }" +
      " issueLabels(first: 250, filter: { or: [ { team: { id: { eq: $team } } }, { team: { null: true } } ] }) { nodes { id name } } }",
      signal, { team: container });
    const team = d.team || {};
    const labels = ((d.issueLabels && d.issueLabels.nodes) || []).filter((l) => typeof l.id === "string" && l.name);
    const people = ((team.members && team.members.nodes) || []).filter((m) => typeof m.id === "string" && m.active !== false);
    const projects = ((team.projects && team.projects.nodes) || [])
      .filter((x) => typeof x.id === "string" && x.name && !x.completedAt && !x.canceledAt && !x.archivedAt);
    const fields: FieldSpec[] = [
      { key: "labels", label: "Labels", kind: "multi", options: labels.map((l) => ({ id: l.id!, label: l.name! })) },
      { key: "assignee", label: "Assignee", kind: "single",
        options: people.map((m) => ({ id: m.id!, label: m.displayName || m.name || m.id! })) },
      { key: "priority", label: "Priority", kind: "single", options: LINEAR_PRIORITIES },
    ];
    if (projects.length) {
      fields.push({ key: "project", label: "Project", kind: "single", options: projects.map((x) => ({ id: x.id!, label: x.name! })) });
    }
    return fields;
  },
  async createIssue(auth, container, values, content, signal) {
    // Files first, so the issue can link them; one that fails is named in the
    // result and the issue is filed anyway.
    const up = await uploadLinearFiles(auth, content.attachments || [], signal);
    const priority = Number(asList(values.priority)[0]);
    const r = await postLinearIssue(
      {
        apiKey: auth.token,
        teamId: container,
        bearer: auth.via === "oauth",
        labelIds: asList(values.labels).filter((x) => LINEAR_ID_RE.test(x)),
        assigneeId: asList(values.assignee).filter((x) => LINEAR_ID_RE.test(x))[0],
        priority: Number.isInteger(priority) ? priority : undefined,
        projectId: asList(values.project).filter((x) => LINEAR_ID_RE.test(x))[0],
        descriptionReady: true,
      },
      { title: content.title, body: linearDescription(content.body, up.links), sendId: content.sendId },
      signal,
    );
    if (up.failed.length) r.notAttached = up.failed;
    r.attached = up.links.length;
    return r;
  },
  async findFiledIssue(auth, _container, sendId, _since, signal) {
    // The send id IS the issue id (postLinearIssue), so ask for it directly.
    if (!isSendId(sendId)) return null;
    try {
      const d = await linearQuery<{ issue?: { identifier?: string; url?: string } | null }>(
        auth, `{ issue(id: "${sendId}") { identifier url } }`, signal);
      const i = d.issue;
      return i && typeof i.url === "string" ? { provider: "linear", ok: true, url: i.url, ref: i.identifier } : null;
    } catch (err) {
      // "Entity not found" — it was never created. Anything else is a real failure.
      if (!(err as { status?: number }).status && /not found/i.test((err as Error).message || "")) return null;
      throw err;
    }
  },
};

// ── Jira ──────────────────────────────────────────────────────────────────
// No OAuth (ADR 010: 3LO needs a client secret). The user's own site, with an
// Atlassian API token (Cloud, Basic auth with the account email) or a personal
// access token (Data Center, Bearer). REST API v2 and wiki markup: both work
// on Cloud and Data Center. The site's origin is an optional host permission
// requested at Connect — covered by the optional <all_urls>, so no manifest
// change. Every call goes from the worker straight to that site.

/**
 * "acme.atlassian.net", "https://acme.atlassian.net/jira/software/…" or a
 * Data Center address with a context path ("https://jira.corp.com/jira") →
 * the base the REST paths hang off, or "" if it isn't one. https only, except
 * localhost (a local test server): a Basic credential never goes over http.
 */
export function normalizeJiraSite(input: unknown): string {
  if (typeof input !== "string") return "";
  let raw = input.trim();
  if (!raw || raw.length > 300 || /\s/.test(raw)) return "";
  if (!/^[a-z]+:\/\//i.test(raw)) raw = "https://" + raw;
  let u: URL;
  try { u = new URL(raw); } catch { return ""; }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return "";
  if (u.username || u.password || (!u.hostname.includes(".") && !local)) return "";
  // Cloud sites live at the root; anything after the host is a UI page.
  if (/\.atlassian\.net$/i.test(u.hostname)) return u.origin;
  // Data Center: keep a context path, drop a UI page under it.
  const path = u.pathname
    .replace(/\/(browse|secure|projects|issues|plugins|rest|login\.jsp|jira\/software|jira\/core)(\/.*)?$/i, "")
    .replace(/\/+$/, "");
  return /^(\/[\w.~-]+)*$/.test(path) ? u.origin + path : "";
}

/** The optional host permission a site needs. Match patterns carry no port. */
export function jiraHostPattern(site: string): string {
  try {
    const u = new URL(site);
    return `${u.protocol}//${u.hostname}/*`;
  } catch { return ""; }
}

/** Plausible shape of an Atlassian API token or a Data Center PAT (the site decides). */
export function plausibleJiraToken(secret: unknown): secret is string {
  return typeof secret === "string" && /^[A-Za-z0-9_\-.:=+/]{16,600}$/.test(secret);
}

/** An email address, loosely: the site is the judge. */
export function plausibleEmail(email: unknown): email is string {
  return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email);
}

/** Basic base64(email:token) for Cloud, Bearer for a Data Center PAT. */
export function jiraAuthHeader(auth: ResolvedAuth): string {
  if (!auth.email) return `Bearer ${auth.token}`;
  const bytes = new TextEncoder().encode(`${auth.email}:${auth.token}`);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return `Basic ${btoa(bin)}`;
}

function jiraBase(auth: ResolvedAuth): string {
  const base = normalizeJiraSite(auth.site || "");
  if (!base) throw new Error("Jira isn't set up: add your site in TraceBug settings.");
  return base;
}

/** Jira's own words for a refusal: errorMessages plus each field's message. */
export function jiraErrorText(body: unknown): { text: string; fields: Record<string, string> } {
  const out: string[] = [];
  const fields: Record<string, string> = {};
  if (body && typeof body === "object") {
    const b = body as { errorMessages?: unknown; errors?: unknown; message?: unknown };
    if (Array.isArray(b.errorMessages)) b.errorMessages.forEach((m) => { if (typeof m === "string" && m) out.push(m); });
    if (b.errors && typeof b.errors === "object" && !Array.isArray(b.errors)) {
      for (const [k, v] of Object.entries(b.errors as Record<string, unknown>)) {
        if (typeof v === "string" && v) { fields[k] = v; out.push(`${k}: ${v}`); }
      }
    }
    if (!out.length && typeof b.message === "string" && b.message) out.push(b.message);
  }
  return { text: out.join("; ").slice(0, 600), fields };
}

/** A refusal with Jira's words, and where to finish by hand (the project in Jira). */
export class JiraRequestError extends ProviderHttpError {
  openUrl?: string;
  fields: Record<string, string>;
  constructor(message: string, status: number, fields: Record<string, string> = {}, openUrl?: string) {
    super(message, status);
    this.name = "JiraRequestError";
    this.fields = fields;
    this.openUrl = openUrl;
  }
}

async function jiraFetch(auth: ResolvedAuth, path: string, signal?: AbortSignal, init: RequestInit = {}): Promise<Response> {
  return fetch(jiraBase(auth) + path, {
    ...init,
    signal,
    cache: "no-store",
    // The token is the credential: never the browser's own Jira session cookie.
    credentials: "omit",
    headers: {
      accept: "application/json",
      authorization: jiraAuthHeader(auth),
      // Jira's XSRF check is for browser forms; this request is an API client.
      "x-atlassian-token": "no-check",
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

/** A JSON answer, or a JiraRequestError carrying Jira's own words. */
async function jiraJson<T>(auth: ResolvedAuth, path: string, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  const res = await jiraFetch(auth, path, signal, init);
  if (res.ok) {
    if (res.status === 204) return {} as T;
    try { return (await res.json()) as T; } catch { throw new Error("Jira returned an unreadable response."); }
  }
  let body: unknown = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  const own = jiraErrorText(body);
  throw new JiraRequestError(jiraStatusText(res.status, own.text), res.status, own.fields);
}

function jiraStatusText(status: number, own: string): string {
  if (status === 401) return "Jira didn't accept this token. Check the email and token, and that the token hasn't expired or been revoked.";
  if (status === 403) return "Your Jira account isn't allowed to do this" + (own ? ` (${own})` : ".");
  const friendly = friendlyStatus(status, "Jira", "tracker");
  return own && own !== friendly ? `${friendly} (${own})` : friendly;
}

const JIRA_KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
const JIRA_ID_RE = /^\d{1,20}$/;
/** Summary is a one-line field of at most 255 characters. */
const JIRA_SUMMARY_MAX = 255;

/** Wiki-markup blocks that must be closed, or the rest renders inside one. */
const JIRA_BLOCKS = ["code", "noformat", "panel", "quote"];

/**
 * Cut a wiki body to Jira's limit at a clean line, close any block left open,
 * and say so. Leaves room for the send marker. Untouched when it fits.
 */
export function capJiraWiki(text: string, limit = PROVIDER_BODY_LIMITS.jira - 80): { text: string; cut: boolean } {
  const body = typeof text === "string" ? text : "";
  if (body.length <= limit) return { text: body, cut: false };
  const notice = "\n\n----\n*Cut off here by TraceBug*: this report is longer than a Jira description takes. " +
    "The full report is the attached TraceBug .html file.";
  const closers = JIRA_BLOCKS.length * 12;
  let keep = body.slice(0, Math.max(0, limit - notice.length - closers));
  const nl = keep.lastIndexOf("\n");
  if (nl > keep.length - 1000) keep = keep.slice(0, nl);
  keep = keep.replace(/\s+$/, "");
  for (const b of JIRA_BLOCKS) {
    const n = (keep.match(new RegExp(`\\{${b}(?::[^}]*)?\\}`, "g")) || []).length;
    if (n % 2 === 1) keep += `\n{${b}}`;
  }
  return { text: keep + notice, cut: true };
}

/** The line a send id is written as in a Jira description (small, grey). */
export function jiraMarker(sendId: string | undefined): string {
  return isSendId(sendId) ? `tracebug:${sendId}` : "";
}

/** Description = the wiki report, then the marker; within Jira's limit. */
export function jiraDescription(content: IssueContent): string {
  const mark = jiraMarker(content.sendId);
  const text = capJiraWiki(content.wiki || content.body).text;
  return mark ? `${text}\n\n{color:#97a0af}${mark}{color}` : text;
}

/** "id:<accountId>" (Cloud) or "name:<username>" (Data Center) → Jira's user ref. */
function jiraUserRef(pick: string): Record<string, string> | null {
  const m = /^(id|name):(.{1,128})$/.exec(pick);
  if (!m) return null;
  return m[1] === "id" ? { accountId: m[2] } : { name: m[2] };
}

/** Free-text labels → Jira labels (no spaces; Jira refuses them). */
export function jiraLabels(v: string | string[] | undefined): string[] {
  const raw = asList(v).join(" ");
  const out: string[] = [];
  for (const l of raw.split(/[\s,]+/)) {
    const label = l.trim().slice(0, 255);
    if (label && !out.includes(label)) out.push(label);
  }
  return out.slice(0, 20);
}

/** Fields we may drop and retry without when the create screen refuses them. */
const JIRA_OPTIONAL_FIELDS: Record<string, string> = { priority: "Priority", labels: "Labels", assignee: "Assignee" };

/** TraceBug's caps: Data Center's default attachment limit is 10 MB. */
export const JIRA_ATTACH_LIMITS = { fileBytes: 10 * 1024 * 1024, totalBytes: 30 * 1024 * 1024, files: 6 };

type JiraProject = { id?: string; key?: string; name?: string; archived?: boolean };
type JiraUser = { accountId?: string; name?: string; displayName?: string; active?: boolean };
type JiraIssueType = { id?: string; name?: string; subtask?: boolean };

export const jira: TrackerAdapter = {
  id: "jira",
  label: "Jira",
  containerNoun: "Project",
  // The site is the user's: trackerHosts() gives its pattern.
  apiHosts: [],
  connect() { return null; },
  async whoAmI(auth, signal) {
    const d = await jiraJson<{ displayName?: string; emailAddress?: string; name?: string }>(auth, "/rest/api/2/myself", signal);
    return d.displayName || d.emailAddress || d.name || "";
  },
  async listContainers(auth, signal) {
    const out: Container[] = [];
    let start = 0;
    try {
      // Cloud and Data Center 8.x+: paged.
      while (out.length < MAX_CONTAINERS) {
        const d = await jiraJson<{ values?: JiraProject[]; isLast?: boolean; total?: number }>(
          auth, `/rest/api/2/project/search?startAt=${start}&maxResults=50&orderBy=name`, signal);
        const page = Array.isArray(d.values) ? d.values : [];
        out.push(...toJiraContainers(page));
        start += page.length;
        if (!page.length || d.isLast === true || (typeof d.total === "number" && start >= d.total)) break;
      }
    } catch (err) {
      // An older Data Center without /project/search: the whole list at once.
      if ((err as { status?: number }).status !== 404) throw err;
      const all = await jiraJson<JiraProject[]>(auth, "/rest/api/2/project", signal);
      out.push(...toJiraContainers(Array.isArray(all) ? all : []));
    }
    return out.slice(0, MAX_CONTAINERS);
  },
  async listFields(auth, container, signal) {
    if (!JIRA_KEY_RE.test(container)) return [];
    const key = encodeURIComponent(container);
    const [types, priorities, people] = await Promise.all([
      jiraIssueTypes(auth, key, signal),
      optionalList(jiraJson<Array<{ id?: string; name?: string }>>(auth, "/rest/api/2/priority", signal)),
      optionalList(jiraJson<JiraUser[]>(auth, `/rest/api/2/user/assignable/search?project=${key}&maxResults=200`, signal)),
    ]);
    const fields: FieldSpec[] = [{
      key: "issuetype",
      label: "Issue type",
      kind: "single",
      required: true,
      options: types,
    }];
    const prio = (Array.isArray(priorities) ? priorities : []).filter((p) => typeof p.id === "string" && JIRA_ID_RE.test(p.id) && p.name);
    if (prio.length) fields.push({ key: "priority", label: "Priority", kind: "single", options: prio.map((p) => ({ id: p.id!, label: p.name! })) });
    const users = (Array.isArray(people) ? people : []).filter((u) => u.active !== false && (u.accountId || u.name)).slice(0, MAX_PEOPLE);
    if (users.length) {
      fields.push({
        key: "assignee",
        label: "Assignee",
        kind: "single",
        options: users.map((u) => ({ id: u.accountId ? `id:${u.accountId}` : `name:${u.name}`, label: u.displayName || u.name || u.accountId! })),
      });
    }
    fields.push({ key: "labels", label: "Labels", kind: "text", options: [], note: "Separate labels with spaces or commas." });
    return fields;
  },
  async createIssue(auth, container, values, content, signal) {
    if (!JIRA_KEY_RE.test(container)) throw new Error(`"${container}" isn't a Jira project key.`);
    const base = jiraBase(auth);
    const type = asList(values.issuetype)[0];
    if (!type || !JIRA_ID_RE.test(type)) throw new Error("Pick an issue type.");
    const summary = (content.title || "Bug report").replace(/[\r\n]+/g, " ").trim().slice(0, JIRA_SUMMARY_MAX);
    const fields: Record<string, unknown> = {
      project: { key: container },
      issuetype: { id: type },
      summary,
      description: jiraDescription(content),
    };
    const prio = asList(values.priority)[0];
    if (prio && JIRA_ID_RE.test(prio)) fields.priority = { id: prio };
    const labels = jiraLabels(values.labels);
    if (labels.length) fields.labels = labels;
    const who = jiraUserRef(asList(values.assignee)[0] || "");
    if (who) fields.assignee = who;

    const post = () => jiraJson<{ key?: string; id?: string }>(auth, "/rest/api/2/issue", signal, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fields }),
    });
    const createUrl = `${base}/secure/CreateIssue!default.jspa`;
    let created: { key?: string; id?: string };
    const skipped: string[] = [];
    try {
      created = await post();
    } catch (err) {
      const e = err as JiraRequestError;
      if (e.status !== 400) throw err;
      // Only the optional fields we chose were refused ("not on the appropriate
      // screen"): drop them and file anyway. A 400 created nothing, so a retry
      // can't file twice.
      const bad = Object.keys(e.fields || {});
      const droppable = bad.length > 0 && bad.every((k) => k in JIRA_OPTIONAL_FIELDS && k in fields);
      if (!droppable) {
        const own = jiraErrorText({ errors: e.fields }).text || e.message;
        throw new JiraRequestError(
          `Jira didn't accept the issue (${own}). This project may need a field TraceBug doesn't fill in: open it in Jira to finish.`,
          400, e.fields, createUrl);
      }
      for (const k of bad) { delete fields[k]; skipped.push(JIRA_OPTIONAL_FIELDS[k]); }
      created = await post();
    }
    if (!created.key || !JIRA_KEY_RE.test(created.key.split("-")[0] || "")) throw new Error("Jira did not return the new issue.");
    const r: CreateIssueResult = { provider: "jira", ok: true, url: `${base}/browse/${encodeURIComponent(created.key)}`, ref: created.key };
    if (skipped.length) r.skippedFields = skipped;
    const up = await uploadJiraFiles(auth, created.key, content.attachments || [], signal);
    r.attached = up.attached;
    if (up.failed.length) r.notAttached = up.failed;
    return r;
  },
  async findFiledIssue(auth, container, sendId, since, signal) {
    const mark = jiraMarker(sendId);
    if (!mark || !JIRA_KEY_RE.test(container)) return null;
    // Issues this user reported in the project since just before the first
    // attempt; the marker in the description says which one is ours.
    const minutes = Math.max(5, Math.ceil((Date.now() - since) / 60_000) + 2);
    const jql = `project = "${container}" AND reporter = currentUser() AND created >= "-${minutes}m" ORDER BY created DESC`;
    const q = `jql=${encodeURIComponent(jql)}&fields=description&maxResults=50`;
    let d: { issues?: Array<{ key?: string; fields?: { description?: unknown } }> };
    try {
      // Cloud's search moved to /search/jql (the old one answers 410).
      d = await jiraJson(auth, `/rest/api/2/search/jql?${q}`, signal);
    } catch (err) {
      const s = (err as { status?: number }).status;
      if (s !== 404 && s !== 405) throw err;
      d = await jiraJson(auth, `/rest/api/2/search?${q}`, signal);
    }
    const hit = (d.issues || []).find((i) => typeof i.fields?.description === "string" && (i.fields.description as string).includes(mark));
    if (!hit || typeof hit.key !== "string") return null;
    return { provider: "jira", ok: true, url: `${jiraBase(auth)}/browse/${encodeURIComponent(hit.key)}`, ref: hit.key };
  },
};

function toJiraContainers(list: JiraProject[]): Container[] {
  return list
    .filter((p) => typeof p.key === "string" && JIRA_KEY_RE.test(p.key) && !p.archived)
    .map((p) => ({ id: p.key!, label: p.name || p.key!, detail: p.key }));
}

/** The project's issue types, "Bug" first; sub-tasks can't be filed alone. */
async function jiraIssueTypes(auth: ResolvedAuth, key: string, signal?: AbortSignal): Promise<FieldOption[]> {
  let list: JiraIssueType[] = [];
  try {
    // Cloud answers { issueTypes }, Data Center 8.4+ { values }.
    const d = await jiraJson<{ issueTypes?: JiraIssueType[]; values?: JiraIssueType[] }>(
      auth, `/rest/api/2/issue/createmeta/${key}/issuetypes?maxResults=100`, signal);
    list = d.issueTypes || d.values || [];
  } catch (err) {
    if ((err as { status?: number }).status !== 404) throw err;
    const p = await jiraJson<{ issueTypes?: JiraIssueType[] }>(auth, `/rest/api/2/project/${key}`, signal);
    list = p.issueTypes || [];
  }
  const opts = list
    .filter((t) => typeof t.id === "string" && JIRA_ID_RE.test(t.id) && t.name && t.subtask !== true)
    .map((t) => ({ id: t.id!, label: t.name! }));
  const bug = opts.findIndex((o) => o.label.toLowerCase() === "bug");
  if (bug > 0) opts.unshift(opts.splice(bug, 1)[0]);
  return opts;
}

/** Attach files to a filed issue, one request each. A failure is named; the issue stays. */
export async function uploadJiraFiles(
  auth: ResolvedAuth,
  key: string,
  files: IssueAttachment[],
  signal?: AbortSignal,
): Promise<{ attached: number; failed: Array<{ name: string; reason: string }> }> {
  const out = { attached: 0, failed: [] as Array<{ name: string; reason: string }> };
  let total = 0;
  for (const f of files.slice(0, JIRA_ATTACH_LIMITS.files)) {
    const size = f.data.byteLength;
    if (size > JIRA_ATTACH_LIMITS.fileBytes || total + size > JIRA_ATTACH_LIMITS.totalBytes) {
      out.failed.push({ name: f.name, reason: `too large (${(size / 1048576).toFixed(1)} MB)` });
      continue;
    }
    try {
      const form = new FormData();
      form.append("file", new Blob([f.data as BlobPart], { type: f.type }), f.name);
      const res = await jiraFetch(auth, `/rest/api/2/issue/${encodeURIComponent(key)}/attachments`, signal, { method: "POST", body: form });
      if (!res.ok) {
        throw new Error(res.status === 413 ? "larger than this Jira site allows"
          : res.status === 403 ? "you can't attach files in this project"
          : `upload refused (HTTP ${res.status})`);
      }
      total += size;
      out.attached++;
    } catch (err) {
      out.failed.push({ name: f.name, reason: (err as Error).message || "upload failed" });
    }
  }
  for (const f of files.slice(JIRA_ATTACH_LIMITS.files)) out.failed.push({ name: f.name, reason: "too many files" });
  return out;
}

/**
 * Look for the issue an earlier, unclear attempt may have filed: once, then
 * once more after a short wait in case the tracker's listing lags.
 */
export async function findFiledIssueWithRetry(
  adapter: TrackerAdapter,
  auth: ResolvedAuth,
  container: string,
  sendId: string,
  since: number,
  signal?: AbortSignal,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<CreateIssueResult | null> {
  if (!adapter.findFiledIssue) return null;
  const first = await adapter.findFiledIssue(auth, container, sendId, since, signal);
  if (first) return first;
  await wait(2000);
  return adapter.findFiledIssue(auth, container, sendId, since, signal);
}

// ── Linear attachments ────────────────────────────────────────────────────
// fileUpload (GraphQL) returns a signed uploadUrl + headers and an assetUrl;
// the worker PUTs the bytes, then links assetUrl in the description. The PUT
// is cross-origin and Linear's storage refuses browser CORS, so it needs a
// host permission for the upload origin — an OPTIONAL one, listed here once
// the owner has confirmed the exact origin (ADR 010). Until then this list is
// empty and every attachment is reported as not attached; the issue is filed.
export const LINEAR_UPLOAD_ORIGINS: readonly string[] = [];

/** "Linear stores attachments on <this>": a name people recognise for the upload origin. */
export function uploadStorageName(origin: string): string {
  const known: Record<string, string> = {
    "https://storage.googleapis.com": "Google Cloud Storage",
    "https://uploads.linear.app": "Linear's own file storage",
  };
  if (known[origin]) return known[origin];
  try { return new URL(origin).hostname; } catch { return origin; }
}

/** TraceBug's own caps (Linear's depend on the workspace's plan). */
export const LINEAR_ATTACH_LIMITS = { fileBytes: 20 * 1024 * 1024, totalBytes: 30 * 1024 * 1024, files: 6 };

const LINEAR_ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const LINEAR_PRIORITIES = [
  { id: "1", label: "Urgent" }, { id: "2", label: "High" }, { id: "3", label: "Medium" }, { id: "4", label: "Low" },
];

export interface UploadOutcome {
  links: Array<{ name: string; type: string; url: string }>;
  failed: Array<{ name: string; reason: string }>;
}

/** Description = the report, then its attachments; within Linear's limit. */
export function linearDescription(body: string, links: UploadOutcome["links"]): string {
  const lines = links.map((l) => (l.type.startsWith("image/") ? `![${mdText(l.name)}](${l.url})` : `[${mdText(l.name)}](${l.url})`));
  const tail = lines.length ? "\n\n**Attachments**\n\n" + lines.join("\n") : "";
  const limit = PROVIDER_BODY_LIMITS.linear - tail.length;
  const text = capProviderBody("linear", body).text;
  return (text.length > limit ? text.slice(0, Math.max(0, limit)) : text) + tail;
}

function mdText(s: string): string {
  return s.replace(/[[\]()\\]/g, "_");
}

export async function uploadLinearFiles(
  auth: ResolvedAuth,
  files: IssueAttachment[],
  signal?: AbortSignal,
  origins: readonly string[] = LINEAR_UPLOAD_ORIGINS,
): Promise<UploadOutcome> {
  const out: UploadOutcome = { links: [], failed: [] };
  let total = 0;
  for (const f of files.slice(0, LINEAR_ATTACH_LIMITS.files)) {
    const size = f.data.byteLength;
    if (!origins.length) { out.failed.push({ name: f.name, reason: "attachments to Linear aren't set up yet" }); continue; }
    if (size > LINEAR_ATTACH_LIMITS.fileBytes || total + size > LINEAR_ATTACH_LIMITS.totalBytes) {
      out.failed.push({ name: f.name, reason: `too large (${(size / 1048576).toFixed(1)} MB)` });
      continue;
    }
    try {
      const d = await linearQuery<{
        fileUpload?: { success?: boolean; uploadFile?: { uploadUrl?: string; assetUrl?: string; headers?: Array<{ key?: string; value?: string }> } | null };
      }>(auth,
        "mutation($contentType: String!, $filename: String!, $size: Int!) { fileUpload(contentType: $contentType, filename: $filename, size: $size) { success uploadFile { uploadUrl assetUrl headers { key value } } } }",
        signal, { contentType: f.type, filename: f.name, size });
      const u = d.fileUpload && d.fileUpload.uploadFile;
      if (!u || typeof u.uploadUrl !== "string" || typeof u.assetUrl !== "string") throw new Error("Linear didn't prepare the upload");
      const dest = new URL(u.uploadUrl);
      if (dest.protocol !== "https:" || !origins.includes(dest.origin)) throw new Error("unexpected upload address");
      const asset = new URL(u.assetUrl);
      if (asset.protocol !== "https:") throw new Error("unexpected file address");
      const headers: Record<string, string> = { "content-type": f.type, "cache-control": "public, max-age=31536000" };
      for (const h of u.headers || []) if (h && typeof h.key === "string" && typeof h.value === "string") headers[h.key] = h.value;
      const put = await fetch(dest.toString(), { method: "PUT", headers, body: new Blob([f.data as BlobPart], { type: f.type }), signal });
      if (!put.ok) throw new Error(`upload refused (HTTP ${put.status})`);
      total += size;
      out.links.push({ name: f.name, type: f.type, url: asset.toString() });
    } catch (err) {
      out.failed.push({ name: f.name, reason: (err as Error).message || "upload failed" });
    }
  }
  for (const f of files.slice(LINEAR_ATTACH_LIMITS.files)) out.failed.push({ name: f.name, reason: "too many files" });
  return out;
}

/** Disconnect: revoke a Linear OAuth grant (public client — no secret). Best effort. */
export async function revokeLinearToken(token: string, hint: "access_token" | "refresh_token"): Promise<boolean> {
  try {
    const res = await fetch("https://api.linear.app/oauth/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, token_type_hint: hint }).toString(),
    });
    return res.ok;
  } catch { return false; }
}

// ── "Use a token instead" (the Create panel) ───────────────────────────────
// The panel sends a pasted token or API key to the worker, which checks it
// against the API here BEFORE saving it. The answer never repeats the secret.

export type SecretCheck =
  | { ok: true; account: string; site?: string }
  | { ok: false; code: "invalid" | "bad_token" | "missing_scope" | "no_access" | "network" | "error"; error: string };

/** A fine-grained personal access token: repository permissions, no scopes. */
export function isFineGrainedToken(secret: string): boolean {
  return /^github_pat_/.test(secret);
}

/** Plausible shape only (the API decides): one line, no spaces, sane length. */
export function plausibleSecret(secret: unknown): secret is string {
  return typeof secret === "string" && /^[A-Za-z0-9_\-.:]{16,400}$/.test(secret);
}

const REPO_RE = /^[\w.-]+\/[\w.-]+$/;

export async function checkTrackerSecret(
  tracker: IssueTracker,
  secret: string,
  container?: string,
  signal?: AbortSignal,
  /** Jira: the site and (Cloud) account email that go with the token. */
  extra?: { site?: unknown; email?: unknown },
): Promise<SecretCheck> {
  if (tracker === "jira") return checkJiraSecret(secret, extra || {}, container, signal);
  const label = tracker === "github" ? "GitHub" : "Linear";
  const noun = tracker === "github" ? "token" : "API key";
  if (!plausibleSecret(secret)) {
    return { ok: false, code: "invalid", error: `That doesn't look like a ${label} ${noun}. Paste the whole ${noun}, with nothing around it.` };
  }
  const auth: ResolvedAuth = { via: "token", token: secret };
  try {
    if (tracker === "github") {
      const res = await fetch(`${GH_API}/user`, { headers: ghHeaders(auth), signal, cache: "no-store" });
      await throwIfGitHubSpecial(res);
      if (res.status === 401) {
        return { ok: false, code: "bad_token", error: "GitHub didn't accept this token. Check it was copied whole and hasn't expired or been revoked." };
      }
      const me = (await parseJsonOrThrow(res, "GitHub", "tracker")) as { login?: string };
      // Classic tokens list their scopes. Fine-grained ones (github_pat_…) have
      // none — GitHub may still send an empty header — so the scope rule is for
      // classic tokens only; their repository permissions show up on the
      // repository check below, or as a clear error at Create.
      const scopes = res.headers.get("x-oauth-scopes");
      if (scopes !== null && !isFineGrainedToken(secret)) {
        const list = scopes.split(",").map((x) => x.trim());
        if (!list.includes("repo") && !list.includes("public_repo")) {
          return { ok: false, code: "missing_scope", error: "This token can't create issues: it needs the \"repo\" scope (or \"public_repo\" for public repositories only)." };
        }
      }
      const repo = typeof container === "string" ? container.trim() : "";
      if (repo && REPO_RE.test(repo)) {
        const r = await ghFetch(auth, `${GH_API}/repos/${repo}`, signal);
        if (r.status === 404 || r.status === 403) {
          return { ok: false, code: "no_access", error: `This token can't see ${repo}. Give it access to that repository (a fine-grained token needs it under "Repository access", with Issues: Read and write).` };
        }
      }
      return { ok: true, account: me.login || "" };
    }
    const d = await linearQuery<{ viewer?: { email?: string; name?: string } }>(auth, "query { viewer { name email } }", signal);
    return { ok: true, account: (d.viewer && (d.viewer.email || d.viewer.name)) || "" };
  } catch (err) {
    const e = err as { name?: string; status?: number; message?: string };
    // SSO and rate limits say exactly what to do; keep their words.
    if (e && (e.name === "GitHubSsoError" || e.name === "GitHubRateLimitError")) {
      return { ok: false, code: "error", error: String(e.message || "") };
    }
    if (e && e.status === 401) return { ok: false, code: "bad_token", error: `${label} didn't accept this ${noun}. Check it was copied whole and hasn't been revoked.` };
    if (e && /permission|scope|forbidden/i.test(e.message || "")) {
      return { ok: false, code: "missing_scope", error: `This ${label} ${noun} doesn't have the permissions TraceBug needs (read, and create issues).` };
    }
    if (e && (e.name === "TypeError" || /failed to fetch|networkerror/i.test(e.message || ""))) {
      return { ok: false, code: "network", error: `Could not reach ${label} to check the ${noun}. Check your connection and try again.` };
    }
    const msg = String((e && e.message) || `${label} request failed.`).split(secret).join("…");
    return { ok: false, code: "error", error: msg };
  }
}

/**
 * Jira: the site must be one, Cloud needs the account email, and the token
 * must sign in (`/myself`). A project key, if given, must be visible. The
 * answer names the account and the normalised site, never the token.
 */
async function checkJiraSecret(
  secret: string,
  extra: { site?: unknown; email?: unknown },
  container?: string,
  signal?: AbortSignal,
): Promise<SecretCheck> {
  const site = normalizeJiraSite(extra.site);
  if (!site) return { ok: false, code: "invalid", error: "That isn't a Jira address. Use your site's address, like https://your-team.atlassian.net." };
  const email = typeof extra.email === "string" ? extra.email.trim() : "";
  const cloud = /\.atlassian\.net$/i.test(new URL(site).hostname);
  if (email && !plausibleEmail(email)) return { ok: false, code: "invalid", error: "That doesn't look like an email address." };
  if (cloud && !email) return { ok: false, code: "invalid", error: "Jira Cloud signs in with your Atlassian account email and an API token. Add the email." };
  if (!plausibleJiraToken(secret)) {
    return { ok: false, code: "invalid", error: "That doesn't look like a Jira token. Paste the whole token, with nothing around it." };
  }
  const auth: ResolvedAuth = email ? { via: "token", token: secret, site, email } : { via: "token", token: secret, site };
  try {
    const account = await jira.whoAmI(auth, signal);
    const key = typeof container === "string" ? container.trim() : "";
    if (key && JIRA_KEY_RE.test(key) && !(await containerAccessible("jira", auth, key, signal))) {
      return { ok: false, code: "no_access", error: `This account can't see the Jira project ${key}.` };
    }
    return { ok: true, account, site };
  } catch (err) {
    const e = err as { name?: string; status?: number; message?: string };
    if (e && e.status === 401) return { ok: false, code: "bad_token", error: "Jira didn't accept this token. Check the email and token, and that the token hasn't expired or been revoked." };
    if (e && e.status === 403) {
      return { ok: false, code: "bad_token", error: "Jira refused the sign-in. After a few failed tries Jira asks for a CAPTCHA: sign in to Jira in a tab once, then try again." };
    }
    if (e && (e.name === "TypeError" || /failed to fetch|networkerror/i.test(e.message || ""))) {
      return { ok: false, code: "network", error: "Could not reach Jira at " + site + ". Check the address and your connection." };
    }
    const msg = String((e && e.message) || "Jira request failed.").split(secret).join("…");
    return { ok: false, code: "error", error: msg };
  }
}

/** Can this credential see this repository/team? For a remembered pick the
 *  list can't vouch for (it hit MAX_CONTAINERS): asked directly. */
export async function containerAccessible(
  tracker: IssueTracker,
  auth: ResolvedAuth,
  container: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (tracker === "jira") {
    if (!JIRA_KEY_RE.test(container)) return false;
    try {
      await jiraJson(auth, `/rest/api/2/project/${encodeURIComponent(container)}`, signal);
      return true;
    } catch (err) {
      const st = (err as { status?: number }).status;
      if (st === 404 || st === 403) return false;
      throw err;
    }
  }
  if (tracker === "github") {
    if (!REPO_RE.test(container)) return false;
    const res = await ghFetch(auth, `${GH_API}/repos/${container}`, signal);
    if (res.status === 404 || res.status === 403) return false;
    const d = (await parseJsonOrThrow(res, "GitHub", "tracker")) as { archived?: boolean; has_issues?: boolean };
    return !d.archived && d.has_issues !== false;
  }
  const d = await linearQuery<{ team?: { id?: string } | null }>(
    auth, "query($id: String!) { team(id: $id) { id } }", signal, { id: container }).catch(() => ({ team: null }));
  return !!(d.team && d.team.id);
}

export const TRACKER_ADAPTERS: Record<IssueTracker, TrackerAdapter> = { github, linear, jira };

export function trackerAdapter(id: string): TrackerAdapter | null {
  return Object.prototype.hasOwnProperty.call(TRACKER_ADAPTERS, id) ? TRACKER_ADAPTERS[id as IssueTracker] : null;
}

/** Where an issue URL from each tracker may point before we open it in a tab. */
export const ISSUE_URL_HOSTS: Record<IssueTracker, string[]> = {
  github: ["github.com"],
  linear: ["linear.app"],
  // Jira's is the connected site's own host (siteHostOf), not a fixed one.
  jira: [],
};

/** The host of the Jira site in a saved config, or "". */
export function jiraSiteHost(integrations: LegacyIntegrations | null | undefined): string {
  const site = normalizeJiraSite(integrations && integrations.jira && integrations.jira.site);
  try { return site ? new URL(site).hostname : ""; } catch { return ""; }
}

/**
 * Only open https URLs on the tracker's own host — the URL came over the
 * network. Jira: exactly the connected site's host (no subdomains).
 */
export function isTrustedIssueUrl(tracker: IssueTracker, url: unknown, integrations?: LegacyIntegrations | null): url is string {
  if (typeof url !== "string") return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:") return false;
  if (tracker === "jira") {
    const host = jiraSiteHost(integrations);
    return !!host && u.hostname === host;
  }
  return (ISSUE_URL_HOSTS[tracker] || []).some((h) => u.hostname === h || u.hostname.endsWith("." + h));
}

/** The host permissions a tracker's API calls need. Jira: its saved site. */
export function trackerHosts(tracker: IssueTracker, integrations: LegacyIntegrations | null | undefined): string[] {
  if (tracker === "jira") {
    const site = normalizeJiraSite(integrations && integrations.jira && integrations.jira.site);
    const p = site ? jiraHostPattern(site) : "";
    return p ? [p] : [];
  }
  const a = trackerAdapter(tracker);
  return a ? a.apiHosts.slice() : [];
}
