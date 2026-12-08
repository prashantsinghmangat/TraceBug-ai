// `npx tracebug check`: which agents have the MCP server, and what it can see.
import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { checkAgentConfigs, checkReport, mentionsTraceBug } from '../cli/check';

const HOME = path.join('/home', 'qa');
const CWD = path.join('/work', 'app');

describe('tracebug check', () => {
  it('recognises the setup lines each agent writes', () => {
    expect(mentionsTraceBug('{"mcpServers":{"tracebug":{"command":"npx","args":["-y","tracebug","mcp"]}}}')).toBe(true);
    expect(mentionsTraceBug('[mcp_servers.tracebug]\ncommand = "npx"\nargs = ["-y", "tracebug", "mcp"]')).toBe(true);
    expect(mentionsTraceBug('{"mcpServers":{"github":{}}}')).toBe(false);
    expect(mentionsTraceBug('{"note":"tracebug-sdk is in package.json"}')).toBe(false);
    expect(mentionsTraceBug(null)).toBe(false);
  });

  it('finds the user-wide or project config, and says which', () => {
    const files: Record<string, string> = {
      [path.join(HOME, '.claude.json')]: '{"mcpServers":{"tracebug":{"command":"cmd","args":["/c","npx","-y","tracebug","mcp"]}}}',
      [path.join(CWD, '.cursor', 'mcp.json')]: '{"mcpServers":{"tracebug":{"command":"npx","args":["-y","tracebug","mcp"]}}}',
    };
    const res = checkAgentConfigs(HOME, CWD, (p) => files[p] ?? null);
    expect(res.map((r) => [r.agent, !!r.found])).toEqual([
      ['Claude Code', true], ['Cursor', true], ['VS Code', false], ['Windsurf', false], ['Codex', false],
    ]);
    expect(res[1].found).toBe(path.join(CWD, '.cursor', 'mcp.json'));
  });

  it('says how to set it up when no agent has it, and when there are no reports', () => {
    const none = checkAgentConfigs(HOME, CWD, () => null);
    const out = checkReport(none, [], null).join('\n');
    expect(out).toMatch(/claude mcp add -s user tracebug -- npx -y tracebug mcp/);
    expect(out).toMatch(/Reports it can see from here: 0/);
    expect(out).toMatch(/Export one from a TraceBug ticket/);
    const some = checkReport(none, ['a.html', 'b.html'], { name: 'b.html', ageMs: 5 * 60000 }).join('\n');
    expect(some).toMatch(/Reports it can see from here: 2\n  newest: b\.html \(5 min ago\)/);
    expect(some).toMatch(/list my TraceBug bug reports/);
  });
});
