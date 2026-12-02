// Share link (competitor gap "share without a server"): the report's .html as a
// SECRET Gist in the user's own GitHub, with fetch mocked.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createSecretGist, isGitHubGistUrl, GIST_MAX_BYTES } from '../src/providers/trackers';

afterEach(() => { vi.restoreAllMocks(); });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const PAT = { via: 'token' as const, token: 'ghp_CLASSIC' };
const APP = { via: 'oauth' as const, token: 'ghu_APP' };
const file = { filename: 'tracebug-report-abcd1234.html', content: '<html>replay</html>', description: 'TraceBug bug report' };

describe('secret Gist', () => {
  it('creates a SECRET gist with the one file and returns its link', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ html_url: 'https://gist.github.com/octo/abc' }, 201));
    expect(await createSecretGist(PAT, file)).toEqual({ url: 'https://gist.github.com/octo/abc' });
    expect(String(spy.mock.calls[0][0])).toBe('https://api.github.com/gists');
    const body = JSON.parse(String((spy.mock.calls[0][1] as RequestInit).body));
    expect(body.public).toBe(false);
    expect(Object.keys(body.files)).toEqual(['tracebug-report-abcd1234.html']);
    expect(body.files['tracebug-report-abcd1234.html'].content).toBe('<html>replay</html>');
  });

  it('says what is missing: the gist scope (token) or the App permission (sign-in)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ message: 'Not Found' }, 404));
    await expect(createSecretGist(PAT, file)).rejects.toThrow(/"gist" scope/);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ message: 'Resource not accessible by integration' }, 403));
    await expect(createSecretGist(APP, file)).rejects.toThrow(/Gists permission/);
  });

  it('refuses a file name it did not make, an oversized report, and a link off gist.github.com', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(createSecretGist(PAT, { ...file, filename: '../x.html' })).rejects.toThrow(/file name/);
    await expect(createSecretGist(PAT, { ...file, content: 'x'.repeat(GIST_MAX_BYTES + 1) })).rejects.toThrow(/too large/);
    expect(spy).not.toHaveBeenCalled();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ html_url: 'https://evil.test/gist' }, 201));
    await expect(createSecretGist(PAT, file)).rejects.toThrow(/link/);
    expect(isGitHubGistUrl('http://gist.github.com/a')).toBe(false);
  });
});
