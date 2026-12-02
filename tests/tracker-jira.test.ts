// Jira (PLAN-jira.md, ADR 010): the token path — site + email + API token on
// Cloud, site + personal access token on Data Center — through the common
// tracker interface, with fetch mocked. No real Jira.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  jira, normalizeJiraSite, jiraHostPattern, jiraAuthHeader, capJiraWiki, jiraDescription, jiraLabels,
  checkTrackerSecret, isTrustedIssueUrl, trackerHosts, trackerAdapter, uploadJiraFiles, JIRA_ATTACH_LIMITS,
  findFiledIssueWithRetry,
} from '../src/providers/trackers';
import { PROVIDER_BODY_LIMITS } from '../src/providers/api';
import { resolveAuth, describeAuth, legacyToken, legacyContainer, ISSUE_TRACKERS } from '../src/providers/auth-store';

afterEach(() => { vi.restoreAllMocks(); });

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const SITE = 'https://acme.atlassian.net';
const CLOUD = { via: 'token' as const, token: 'ATATT3xFfGF0_tok=1A2B3C4D', site: SITE, email: 'qa@acme.test' };
const DC = { via: 'token' as const, token: 'NjQ1MjE4ODU2MTk4OkPAT+abc/def', site: 'https://jira.corp.test/jira' };
const SEND_ID = '0b7f8e2a-1234-4cde-9abc-0123456789ab';

const urlOf = (spy: ReturnType<typeof vi.spyOn>, i: number) => String(spy.mock.calls[i][0]);
const initOf = (spy: ReturnType<typeof vi.spyOn>, i: number) => spy.mock.calls[i][1] as RequestInit;

describe('Jira site address', () => {
  it('takes a bare host, a Cloud UI page or a Data Center context path', () => {
    expect(normalizeJiraSite('acme.atlassian.net')).toBe(SITE);
    expect(normalizeJiraSite('https://acme.atlassian.net/jira/software/projects/ENG/boards/1')).toBe(SITE);
    expect(normalizeJiraSite('https://jira.corp.test/jira/browse/ENG-4')).toBe('https://jira.corp.test/jira');
    expect(normalizeJiraSite('https://jira.corp.test/')).toBe('https://jira.corp.test');
    expect(normalizeJiraSite('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
  });

  it('refuses http (a Basic credential), userinfo, junk and non-strings', () => {
    expect(normalizeJiraSite('http://jira.corp.test')).toBe('');
    expect(normalizeJiraSite('https://user:pw@acme.atlassian.net')).toBe('');
    expect(normalizeJiraSite('javascript:alert(1)')).toBe('');
    expect(normalizeJiraSite('not a site')).toBe('');
    expect(normalizeJiraSite('intranet')).toBe('');
    expect(normalizeJiraSite(42)).toBe('');
  });

  it('asks for exactly that host (no port: match patterns carry none)', () => {
    expect(jiraHostPattern(SITE)).toBe('https://acme.atlassian.net/*');
    expect(jiraHostPattern('http://127.0.0.1:8080')).toBe('http://127.0.0.1/*');
    expect(jiraHostPattern('https://jira.corp.test/jira')).toBe('https://jira.corp.test/*');
  });

  it('is covered by the optional <all_urls> already in both manifests: no manifest change', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['tracebug-extension/build/manifest.base.json', 'tracebug-extension/manifest.json']) {
      const m = JSON.parse(readFileSync(f, 'utf8'));
      expect(m.optional_host_permissions).toContain('<all_urls>');
      expect(JSON.stringify(m.host_permissions || [])).not.toMatch(/atlassian/);
    }
  });
});

describe('Jira auth header', () => {
  it('Cloud: Basic base64(email:token); Data Center: Bearer', () => {
    expect(jiraAuthHeader(CLOUD)).toBe('Basic ' + Buffer.from('qa@acme.test:ATATT3xFfGF0_tok=1A2B3C4D').toString('base64'));
    expect(jiraAuthHeader(DC)).toBe('Bearer NjQ1MjE4ODU2MTk4OkPAT+abc/def');
  });

  it('encodes a non-ASCII email as UTF-8', () => {
    const h = jiraAuthHeader({ ...CLOUD, email: 'jürgen@acme.test' });
    expect(Buffer.from(h.slice(6), 'base64').toString('utf8')).toBe('jürgen@acme.test:ATATT3xFfGF0_tok=1A2B3C4D');
  });
});

describe('Jira adapter', () => {
  it('names the account; never sends the browser session cookie', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ displayName: 'Q. A.', emailAddress: 'qa@acme.test' }));
    expect(await jira.whoAmI(CLOUD)).toBe('Q. A.');
    expect(urlOf(spy, 0)).toBe(`${SITE}/rest/api/2/myself`);
    expect(initOf(spy, 0)).toMatchObject({ credentials: 'omit', cache: 'no-store' });
    expect(initOf(spy, 0).headers).toMatchObject({ 'x-atlassian-token': 'no-check' });
  });

  it('lists projects across pages, skipping archived ones', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ values: [{ key: 'ENG', name: 'Engineering' }, { key: 'OLD', name: 'Old', archived: true }], isLast: false, total: 3 }))
      .mockResolvedValueOnce(json({ values: [{ key: 'QA', name: 'Quality' }], isLast: true }));
    expect(await jira.listContainers(CLOUD)).toEqual([
      { id: 'ENG', label: 'Engineering', detail: 'ENG' },
      { id: 'QA', label: 'Quality', detail: 'QA' },
    ]);
    expect(urlOf(spy, 1)).toContain('startAt=2');
  });

  it('an older Data Center without /project/search: the plain list', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ errorMessages: ['Not found'] }, 404))
      .mockResolvedValueOnce(json([{ key: 'OPS', name: 'Operations' }]));
    expect((await jira.listContainers(DC)).map((p) => p.id)).toEqual(['OPS']);
    expect(urlOf(spy, 1)).toBe('https://jira.corp.test/jira/rest/api/2/project');
    expect(initOf(spy, 1).headers).toMatchObject({ authorization: 'Bearer NjQ1MjE4ODU2MTk4OkPAT+abc/def' });
  });

  it('fields: issue type required with Bug first (no sub-tasks), priority, assignee ids, labels as text', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => {
      const url = String(u);
      if (url.includes('/issue/createmeta/ENG/issuetypes')) {
        return json({ issueTypes: [{ id: '10001', name: 'Task' }, { id: '10004', name: 'Bug' }, { id: '10005', name: 'Sub-task', subtask: true }] });
      }
      if (url.endsWith('/rest/api/2/priority')) return json([{ id: '2', name: 'High' }, { id: '3', name: 'Medium' }]);
      if (url.includes('/user/assignable/search')) {
        return json([{ accountId: '5b10a', displayName: 'Ana' }, { accountId: 'gone', displayName: 'Old', active: false }]);
      }
      return json({}, 404);
    });
    const fields = await jira.listFields(CLOUD, 'ENG');
    expect(fields.map((f) => [f.key, f.kind, !!f.required])).toEqual([
      ['issuetype', 'single', true], ['priority', 'single', false], ['assignee', 'single', false], ['labels', 'text', false],
    ]);
    expect(fields[0].options).toEqual([{ id: '10004', label: 'Bug' }, { id: '10001', label: 'Task' }]);
    expect(fields[2].options).toEqual([{ id: 'id:5b10a', label: 'Ana' }]);
  });

  it('Data Center: issue types from the project when createmeta is missing; people by name', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => {
      const url = String(u);
      if (url.includes('/issue/createmeta/')) return json({}, 404);
      if (url.endsWith('/rest/api/2/project/OPS')) return json({ issueTypes: [{ id: '1', name: 'Bug' }] });
      if (url.endsWith('/rest/api/2/priority')) return json({}, 403);
      if (url.includes('/user/assignable/search')) return json([{ name: 'jdoe', displayName: 'J. Doe' }]);
      return json({}, 404);
    });
    const fields = await jira.listFields(DC, 'OPS');
    expect(fields.map((f) => f.key)).toEqual(['issuetype', 'assignee', 'labels']);
    expect(fields[1].options).toEqual([{ id: 'name:jdoe', label: 'J. Doe' }]);
  });

  it('never builds a URL from a malformed project key', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await jira.listFields(CLOUD, '../admin')).toEqual([]);
    await expect(jira.createIssue(CLOUD, 'ENG/../x', { issuetype: '1' }, { title: 't', body: 'b' })).rejects.toThrow(/project key/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('files into the project: wiki description with the marker, summary capped, fields mapped', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ id: '100', key: 'ENG-42' }, 201));
    const r = await jira.createIssue(CLOUD, 'ENG',
      { issuetype: '10004', priority: '2', labels: 'checkout, regression checkout', assignee: 'id:5b10a' },
      { title: 'x'.repeat(300) + '\nsecond line', body: '## markdown', wiki: 'h3. Steps\n# Click Pay', sendId: SEND_ID });
    expect(r).toMatchObject({ provider: 'jira', ok: true, url: `${SITE}/browse/ENG-42`, ref: 'ENG-42', attached: 0 });
    expect(urlOf(spy, 0)).toBe(`${SITE}/rest/api/2/issue`);
    const sent = JSON.parse(String(initOf(spy, 0).body)).fields;
    expect(sent.project).toEqual({ key: 'ENG' });
    expect(sent.issuetype).toEqual({ id: '10004' });
    expect(sent.priority).toEqual({ id: '2' });
    expect(sent.labels).toEqual(['checkout', 'regression']);
    expect(sent.assignee).toEqual({ accountId: '5b10a' });
    expect(sent.summary.length).toBe(255);
    expect(sent.summary).not.toContain('\n');
    expect(sent.description).toBe(`h3. Steps\n# Click Pay\n\n{color:#97a0af}tracebug:${SEND_ID}{color}`);
  });

  it('uses the Markdown body when no wiki came, and a Data Center user by name', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ key: 'OPS-1' }, 201));
    await jira.createIssue(DC, 'OPS', { issuetype: '1', assignee: 'name:jdoe' }, { title: 't', body: 'plain body' });
    const sent = JSON.parse(String(initOf(spy, 0).body)).fields;
    expect(sent.description).toBe('plain body');
    expect(sent.assignee).toEqual({ name: 'jdoe' });
    expect(urlOf(spy, 0)).toBe('https://jira.corp.test/jira/rest/api/2/issue');
  });

  it('needs an issue type', async () => {
    await expect(jira.createIssue(CLOUD, 'ENG', {}, { title: 't', body: 'b' })).rejects.toThrow(/issue type/);
  });

  it('a create screen without priority/labels: drops them, files anyway, and says which', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ errors: { priority: "Field 'priority' cannot be set. It is not on the appropriate screen, or unknown." } }, 400))
      .mockResolvedValueOnce(json({ key: 'ENG-7' }, 201));
    const r = await jira.createIssue(CLOUD, 'ENG', { issuetype: '1', priority: '2', labels: 'a' }, { title: 't', body: 'b' });
    expect(r.ref).toBe('ENG-7');
    expect(r.skippedFields).toEqual(['Priority']);
    const retry = JSON.parse(String(initOf(spy, 1).body)).fields;
    expect(retry.priority).toBeUndefined();
    expect(retry.labels).toEqual(['a']);
  });

  it("a required custom field: Jira's own words, and where to finish in Jira", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ errors: { customfield_10020: 'Team is required.' } }, 400));
    const err = await jira.createIssue(CLOUD, 'ENG', { issuetype: '1' }, { title: 't', body: 'b' }).catch((e) => e);
    expect(err.name).toBe('JiraRequestError');
    expect(err.status).toBe(400);
    expect(err.message).toContain('customfield_10020: Team is required.');
    expect(err.openUrl).toBe(`${SITE}/secure/CreateIssue!default.jspa`);
  });

  it('401 and 403 say what to do; the status rides along for the auth store', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({}, 401));
    const e401 = await jira.whoAmI(CLOUD).catch((e) => e);
    expect(e401.status).toBe(401);
    expect(e401.message).toMatch(/didn't accept this token/);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ errorMessages: ['You do not have permission to create issues in this project.'] }, 403));
    const e403 = await jira.createIssue(CLOUD, 'ENG', { issuetype: '1' }, { title: 't', body: 'b' }).catch((e) => e);
    expect(e403.message).toMatch(/isn't allowed.*permission to create issues/);
  });

  it('attaches files after filing; a refused one is named and the issue stays', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ key: 'ENG-9' }, 201))
      .mockResolvedValueOnce(json([{ id: '1' }]))
      .mockResolvedValueOnce(new Response('', { status: 413 }));
    const png = { name: 'shot.png', type: 'image/png', data: new Uint8Array([1, 2, 3]) };
    const html = { name: 'report.html', type: 'text/html', data: new Uint8Array([60, 104]) };
    const r = await jira.createIssue(CLOUD, 'ENG', { issuetype: '1' }, { title: 't', body: 'b', attachments: [png, html] });
    expect(r.attached).toBe(1);
    expect(r.notAttached).toEqual([{ name: 'report.html', reason: 'larger than this Jira site allows' }]);
    expect(urlOf(spy, 1)).toBe(`${SITE}/rest/api/2/issue/ENG-9/attachments`);
    const init = initOf(spy, 1);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'x-atlassian-token': 'no-check' });
    expect(init.body).toBeInstanceOf(FormData);
    expect(((init.body as FormData).get('file') as File).name).toBe('shot.png');
  });

  it("caps attachments by TraceBug's limits without asking Jira", async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const big = { name: 'big.png', type: 'image/png', data: new Uint8Array(JIRA_ATTACH_LIMITS.fileBytes + 1) };
    const many = Array.from({ length: JIRA_ATTACH_LIMITS.files + 1 }, (_, i) => ({ name: `s${i}.png`, type: 'image/png', data: new Uint8Array(JIRA_ATTACH_LIMITS.fileBytes + 1) }));
    const r = await uploadJiraFiles(CLOUD, 'ENG-1', [big, ...many]);
    expect(r.attached).toBe(0);
    expect(r.failed[0].reason).toMatch(/too large/);
    expect(r.failed.at(-1)!.reason).toBe('too many files');
    expect(spy).not.toHaveBeenCalled();
  });

  it('a retry finds the issue an unclear attempt filed: this user, this project, by marker', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ issues: [
      { key: 'ENG-5', fields: { description: 'someone else' } },
      { key: 'ENG-6', fields: { description: `report\n{color:#97a0af}tracebug:${SEND_ID}{color}` } },
    ] }));
    const r = await jira.findFiledIssue!(CLOUD, 'ENG', SEND_ID, Date.now() - 30_000);
    expect(r).toEqual({ provider: 'jira', ok: true, url: `${SITE}/browse/ENG-6`, ref: 'ENG-6' });
    const jql = decodeURIComponent(urlOf(spy, 0).split('jql=')[1].split('&')[0]);
    expect(urlOf(spy, 0)).toContain('/rest/api/2/search/jql?');
    expect(jql).toMatch(/^project = "ENG" AND reporter = currentUser\(\) AND created >= "-\d+m"/);
  });

  it('Data Center has only /search: the retry falls back to it', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) =>
      String(u).includes('/search/jql?') ? json({}, 404) : json({ issues: [] }));
    // Two looks (the listing may lag), each trying /search/jql then /search.
    expect(await findFiledIssueWithRetry(jira, DC, 'OPS', SEND_ID, Date.now(), undefined, async () => {})).toBeNull();
    expect(spy).toHaveBeenCalledTimes(4);
    expect(urlOf(spy, 1)).toContain('/rest/api/2/search?');
  });

  it('never searches with a malformed send id or key', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await jira.findFiledIssue!(CLOUD, 'ENG', 'not-a-uuid', 0)).toBeNull();
    expect(await jira.findFiledIssue!(CLOUD, 'EN"G', SEND_ID, 0)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('has no Connect (no OAuth for a public client) and is found by id', () => {
    expect(jira.connect()).toBeNull();
    expect(trackerAdapter('jira')).toBe(jira);
    expect(ISSUE_TRACKERS).toContain('jira');
  });
});

describe('Jira description', () => {
  it('fits Jira: cut at a line, open blocks closed, with a notice', () => {
    const long = 'h3. Console\n{code}\n' + 'error line\n'.repeat(5000);
    const c = capJiraWiki(long);
    expect(c.cut).toBe(true);
    expect(c.text.length).toBeLessThanOrEqual(PROVIDER_BODY_LIMITS.jira - 80);
    expect((c.text.match(/\{code\}/g) || []).length % 2).toBe(0);
    expect(c.text).toMatch(/Cut off here by TraceBug/);
    expect(capJiraWiki('short').cut).toBe(false);
  });

  it('with the marker, still within the field limit', () => {
    const d = jiraDescription({ title: 't', body: '', wiki: 'x'.repeat(40000), sendId: SEND_ID });
    expect(d.length).toBeLessThanOrEqual(PROVIDER_BODY_LIMITS.jira);
    expect(d.endsWith(`tracebug:${SEND_ID}{color}`)).toBe(true);
  });

  it('labels: split on spaces and commas, no repeats, at most 20', () => {
    expect(jiraLabels('a, b  c,,a')).toEqual(['a', 'b', 'c']);
    expect(jiraLabels(Array.from({ length: 30 }, (_, i) => `l${i}`))).toHaveLength(20);
  });
});

describe('Jira secret check (save from Settings)', () => {
  it('refuses a bad site, a Cloud site without email, and a junk token — before any request', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await checkTrackerSecret('jira', CLOUD.token, undefined, undefined, { site: 'http://acme.test', email: 'qa@acme.test' }))
      .toMatchObject({ ok: false, code: 'invalid' });
    expect(await checkTrackerSecret('jira', CLOUD.token, undefined, undefined, { site: SITE }))
      .toMatchObject({ ok: false, code: 'invalid', error: expect.stringMatching(/email/) });
    expect(await checkTrackerSecret('jira', 'short', undefined, undefined, { site: SITE, email: 'qa@acme.test' }))
      .toMatchObject({ ok: false, code: 'invalid' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('a working token: the account and the normalised site, never the token', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ displayName: 'Q. A.' }));
    const r = await checkTrackerSecret('jira', CLOUD.token, undefined, undefined, { site: 'acme.atlassian.net/jira/software', email: 'qa@acme.test' });
    expect(r).toEqual({ ok: true, account: 'Q. A.', site: SITE });
  });

  it('Data Center: no email, Bearer', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ name: 'jdoe' }));
    expect(await checkTrackerSecret('jira', DC.token, undefined, undefined, { site: DC.site })).toEqual({ ok: true, account: 'jdoe', site: DC.site });
    expect(initOf(spy, 0).headers).toMatchObject({ authorization: `Bearer ${DC.token}` });
  });

  it('401: bad token; 403: the CAPTCHA hint; network: names the site; a project it cannot see', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({}, 401));
    expect(await checkTrackerSecret('jira', CLOUD.token, undefined, undefined, CLOUD)).toMatchObject({ ok: false, code: 'bad_token' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({}, 403));
    expect((await checkTrackerSecret('jira', CLOUD.token, undefined, undefined, CLOUD) as { error: string }).error).toMatch(/CAPTCHA/);
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect((await checkTrackerSecret('jira', CLOUD.token, undefined, undefined, CLOUD) as { error: string }).error).toContain(SITE);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ displayName: 'Q' })).mockResolvedValueOnce(json({}, 404));
    expect(await checkTrackerSecret('jira', CLOUD.token, 'SECRET', undefined, CLOUD)).toMatchObject({ ok: false, code: 'no_access' });
  });
});

describe('Jira links and hosts', () => {
  const integrations = { jira: { site: SITE, email: 'qa@acme.test', token: 't' } };

  it("opens only https links on the connected site's own host", () => {
    expect(isTrustedIssueUrl('jira', `${SITE}/browse/ENG-1`, integrations)).toBe(true);
    expect(isTrustedIssueUrl('jira', 'https://evil.atlassian.net/browse/ENG-1', integrations)).toBe(false);
    expect(isTrustedIssueUrl('jira', 'https://x.acme.atlassian.net/browse/ENG-1', integrations)).toBe(false);
    expect(isTrustedIssueUrl('jira', `${SITE}/browse/ENG-1`, {})).toBe(false);
    expect(isTrustedIssueUrl('jira', 'http://acme.atlassian.net/browse/ENG-1', integrations)).toBe(false);
  });

  it("needs only the saved site's host; GitHub and Linear keep theirs", () => {
    expect(trackerHosts('jira', integrations)).toEqual(['https://acme.atlassian.net/*']);
    expect(trackerHosts('jira', {})).toEqual([]);
    expect(trackerHosts('github', integrations)).toEqual(['https://api.github.com/*']);
    expect(trackerHosts('linear', integrations)).toEqual(['https://api.linear.app/*']);
  });
});

describe('Jira in the auth store', () => {
  const store = (map = {}) => ({ read: async () => map, write: async () => {} });

  it('a pasted Jira token resolves with its site and email (all needed to call)', async () => {
    const integrations = { jira: { site: SITE, email: 'qa@acme.test', token: 'ATATT3xFfGF0_tok=1A2B3C4D', project: 'ENG' } };
    const auth = await resolveAuth({ store: store(), tracker: 'jira', label: 'Jira', integrations, spec: null });
    expect(auth).toEqual(CLOUD);
    expect(legacyContainer('jira', integrations)).toBe('ENG');
    expect(describeAuth('jira', {}, integrations)).toEqual({ connected: true, via: 'token', needsReconnect: false });
  });

  it('a token without its site is not a connection', async () => {
    const integrations = { jira: { token: 'ATATT3xFfGF0_tok=1A2B3C4D' } };
    expect(legacyToken('jira', integrations)).toBe('');
    await expect(resolveAuth({ store: store(), tracker: 'jira', label: 'Jira', integrations, spec: null })).rejects.toThrow(/not connected/);
  });
});
