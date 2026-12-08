import { describe, it, expect } from 'vitest';
import {
  captureComponentInfo,
  cleanSourcePath,
  firstAppFrame,
  formatComponentLine,
} from '../src/framework-info';

// Fake fibers only: no React dependency (ADR 005).
type F = Record<string, unknown>;
const fiber = (type: unknown, ret: F | null, extra: F = {}): F => ({ type, return: ret, ...extra });
function attach(el: Element, f: F, key = '__reactFiber$abc123') {
  (el as unknown as F)[key] = f;
  return el;
}
function ProfileCard() { return null; }
function Settings() { return null; }
function App() { return null; }

describe('cleanSourcePath', () => {
  it('cuts POSIX and Windows absolute paths to project-relative, never keeping the home dir', () => {
    expect(cleanSourcePath('/Users/alice/work/shop/src/components/Card.tsx')).toBe('src/components/Card.tsx');
    expect(cleanSourcePath('C:\\Users\\alice\\shop\\src\\Card.tsx')).toBe('src/Card.tsx');
    expect(cleanSourcePath('/home/al/mono/packages/web/src/x.tsx')).toBe('packages/web/src/x.tsx');
    expect(cleanSourcePath('/home/al/proj/app/page.tsx')).toBe('app/page.tsx');
  });
  it('keeps only the basename when an absolute path has no known folder', () => {
    expect(cleanSourcePath('C:/Users/alice/proj/Card.tsx')).toBe('Card.tsx');
    expect(cleanSourcePath('/Users/alice/Card.jsx')).toBe('Card.jsx');
  });
  it('strips URL origins, bundler prefixes and query strings', () => {
    expect(cleanSourcePath('http://localhost:5173/src/Card.tsx?t=1712345')).toBe('src/Card.tsx');
    expect(cleanSourcePath('webpack-internal:///(app-pages-browser)/./src/Card.tsx')).toBe('src/Card.tsx');
    expect(cleanSourcePath('webpack://shop/./src/Card.tsx')).toBe('src/Card.tsx');
    expect(cleanSourcePath('file:///Users/alice/shop/src/Card.tsx')).toBe('src/Card.tsx');
    expect(cleanSourcePath('./Card.tsx')).toBe('Card.tsx');
  });
  it('keeps node_modules paths from node_modules on', () => {
    expect(cleanSourcePath('/Users/alice/shop/node_modules/@mui/Button.js')).toBe('node_modules/@mui/Button.js');
  });
});

describe('firstAppFrame', () => {
  it('skips React runtime and dependency frames (Chrome format)', () => {
    const stack = [
      'Error: react-stack-top-frame',
      '    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=9:250:12)',
      '    at ProfileCard (http://localhost:5173/src/components/ProfileCard.tsx?t=171:42:7)',
      '    at Settings (http://localhost:5173/src/Settings.tsx:10:3)',
    ].join('\n');
    expect(firstAppFrame(stack)).toBe('src/components/ProfileCard.tsx:42:7');
  });
  it('reads Firefox frames', () => {
    expect(firstAppFrame('ProfileCard@http://localhost:5173/src/Card.tsx:8:2\n')).toBe('src/Card.tsx:8:2');
  });
  it('returns undefined when only framework frames are present', () => {
    expect(firstAppFrame('Error\n    at x (http://h/node_modules/react-dom/index.js:1:2)')).toBeUndefined();
  });
});

describe('captureComponentInfo', () => {
  it('returns undefined for an element React did not render', () => {
    expect(captureComponentInfo(document.createElement('div'))).toBeUndefined();
  });

  it('names the nearest components and the JSX line of the element (React <= 18 dev)', () => {
    const app = fiber(App, null);
    const settings = fiber(Settings, app);
    const card = fiber(ProfileCard, settings);
    const host = fiber('div', card, {
      _debugSource: { fileName: '/Users/alice/shop/src/components/ProfileCard.tsx', lineNumber: 42, columnNumber: 5 },
    });
    const el = attach(document.createElement('div'), host);
    expect(captureComponentInfo(el)).toEqual({
      framework: 'react',
      names: ['ProfileCard', 'Settings', 'App'],
      source: { file: 'src/components/ProfileCard.tsx', line: 42, column: 5 },
    });
  });

  it('finds the fiber on an ancestor when the element itself has none, and reads React 16 keys', () => {
    const host = fiber('section', fiber(ProfileCard, null));
    const parent = attach(document.createElement('section'), host, '__reactInternalInstance$x9');
    const child = document.createElement('span');
    parent.appendChild(child);
    expect(captureComponentInfo(child)?.names).toEqual(['ProfileCard']);
  });

  it('unwraps memo and forwardRef, and prefers displayName', () => {
    function Inner() { return null; }
    const named = Object.assign(function X() { return null; }, { displayName: 'FancyButton' });
    const host = fiber('button', fiber({ render: named }, fiber({ type: Inner }, fiber({ _context: {} }, null))));
    const el = attach(document.createElement('button'), host);
    expect(captureComponentInfo(el)?.names).toEqual(['FancyButton', 'Inner']);
  });

  it('skips library locations and uses the line where the app used the component', () => {
    function Button() { return null; }
    const usage = fiber(Button, fiber(ProfileCard, null), {
      _debugSource: { fileName: '/Users/alice/shop/src/ProfileCard.tsx', lineNumber: 12 },
    });
    const host = fiber('span', usage, {
      _debugSource: { fileName: '/Users/alice/shop/node_modules/ui/Button.js', lineNumber: 3 },
    });
    const el = attach(document.createElement('span'), host);
    expect(captureComponentInfo(el)?.source).toEqual({ file: 'src/ProfileCard.tsx', line: 12 });
  });

  it('takes only the FILE from the React 19 creation stack (its line points into transformed code)', () => {
    const host = fiber('div', fiber(ProfileCard, null), {
      _debugStack: { stack: 'Error: react-stack-top-frame\n    at jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js:1:1)\n    at ProfileCard (http://localhost:5173/src/ProfileCard.tsx?t=1:42:7)' },
    });
    const info = captureComponentInfo(attach(document.createElement('div'), host));
    expect(info?.source).toEqual({ file: 'src/ProfileCard.tsx' });
    expect(formatComponentLine(info!)).toBe('<ProfileCard> · src/ProfileCard.tsx');
  });

  it('flags minified production names instead of returning garbage', () => {
    function e() { return null; }
    function Xe() { return null; }
    const host = fiber('div', fiber(e, fiber(Xe, null)));
    const info = captureComponentInfo(attach(document.createElement('div'), host));
    expect(info).toEqual({ framework: 'react', names: [], minified: true });
    expect(formatComponentLine(info!)).toMatch(/minified/);
  });

  it('stops on a cyclic fiber chain and survives throwing getters', () => {
    const a: F = { type: ProfileCard };
    a.return = a;
    expect(captureComponentInfo(attach(document.createElement('div'), a))?.names).toEqual(['ProfileCard']);

    const bad = { get type() { throw new Error('boom'); }, return: null };
    expect(captureComponentInfo(attach(document.createElement('div'), bad as unknown as F))).toBeUndefined();
  });

  it('never reads props or state', () => {
    const host = fiber('div', fiber(ProfileCard, null), {
      memoizedProps: { email: 'jane.doe@example.com' },
      memoizedState: { token: 'secret' },
    });
    const info = captureComponentInfo(attach(document.createElement('div'), host));
    expect(JSON.stringify(info)).not.toMatch(/jane|secret/);
  });
});

describe('formatComponentLine', () => {
  it('shows up to three names and the location', () => {
    expect(formatComponentLine({
      framework: 'react', names: ['A1x', 'B2x', 'C3x', 'D4x'], source: { file: 'src/a.tsx', line: 4 },
    })).toBe('<A1x> in <B2x> in <C3x> · src/a.tsx:4');
    expect(formatComponentLine({ framework: 'react', names: ['Card'], source: { file: 'src/c.tsx' } }))
      .toBe('<Card> · src/c.tsx');
  });
});

describe('component line in the GitHub issue body', async () => {
  const { generateGitHubIssue } = await import('../src/github-issue');
  const { buildReport } = await import('../src/report-builder');
  it('adds a Component line under the element evidence', () => {
    const env = { browser: 'Chrome', browserVersion: '149', os: 'Windows', viewport: '1280x720', screenResolution: '1920x1080',
      language: 'en', timezone: 'UTC', userAgent: 'x', url: 'http://localhost/', deviceType: 'desktop', connectionType: '4g', timestamp: 1 };
    const r = buildReport({ sessionId: 'abcdef1234', projectId: 'p', createdAt: 1, updatedAt: 1, errorMessage: null, errorStack: null,
      reproSteps: null, errorSummary: null, events: [], annotations: [], environment: env } as never, []);
    r.elementAnnotations = [{
      id: 'ea_1', timestamp: 1, selector: '.card', tagName: 'div', innerText: '', boundingRect: { x: 0, y: 0, width: 1, height: 1 },
      intent: 'inspect', severity: 'info', comment: 'radius wrong', page: '/', scrollX: 0, scrollY: 0,
      component: { framework: 'react', names: ['ProfileCard'], source: { file: 'src/ProfileCard.tsx', line: 42 } },
    }];
    expect(generateGitHubIssue(r)).toContain('Component: `<ProfileCard> · src/ProfileCard.tsx:42`');
  });
});
