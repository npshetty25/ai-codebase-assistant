import { describe, expect, it } from 'vitest';
import { fuzzyMatch } from '../fuzzy';

const rank = (query: string, items: string[]) =>
  items
    .map((t) => ({ t, m: fuzzyMatch(query, t) }))
    .filter((r) => r.m)
    .sort((a, b) => b.m!.score - a.m!.score)
    .map((r) => r.t);

describe('fuzzyMatch', () => {
  it('matches characters in order, case-insensitively', () => {
    expect(fuzzyMatch('ac', 'src/AuthContext.tsx')).not.toBeNull();
    expect(fuzzyMatch('ca', 'abc')).toBeNull();
    expect(fuzzyMatch('xyz', 'src/app.ts')).toBeNull();
  });

  it('matches everything for an empty query', () => {
    expect(fuzzyMatch('  ', 'anything')).toEqual({ score: 0, positions: [] });
  });

  it('reports the matched positions', () => {
    expect(fuzzyMatch('app', 'src/app.ts')!.positions).toEqual([4, 5, 6]);
    expect(fuzzyMatch('sa', 'src/app.ts')!.positions).toEqual([0, 4]);
  });

  it('ignores spaces in the query', () => {
    expect(fuzzyMatch('auth ctx', 'src/AuthContext.tsx')).not.toBeNull();
  });

  it('prefers file names over folder names', () => {
    expect(rank('auth', ['src/auth/index.ts', 'src/middlewares/auth.ts'])[0]).toBe('src/middlewares/auth.ts');
  });

  it('prefers contiguous and word-start matches', () => {
    expect(rank('chat', ['src/cache/hat.ts', 'src/pages/ChatPage.tsx'])[0]).toBe('src/pages/ChatPage.tsx');
    expect(rank('cp', ['src/components/CommandPalette.tsx', 'src/lib/scope.ts'])[0]).toBe(
      'src/components/CommandPalette.tsx'
    );
  });

  it('prefers shorter paths when matches are equal', () => {
    expect(rank('index', ['a/very/deep/folder/index.ts', 'src/index.ts'])[0]).toBe('src/index.ts');
  });
});
