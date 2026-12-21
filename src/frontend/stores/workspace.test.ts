import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { useWorkspace } from './workspace';

afterEach(() => {
  useWorkspace.getState().disconnect();
  vi.restoreAllMocks();
});

it('discards a late response even when reopening the same folder', async () => {
  const config = { isDemo: true, repoName: 'demo', repoRoot: '/demo' };
  const { disconnect, setRepoConfig, loadTags } = useWorkspace.getState();
  setRepoConfig(config);
  let resolveTags!: (tags: string[]) => void;
  vi.spyOn(api, 'fetchTags').mockReturnValueOnce(new Promise<string[]>(resolve => { resolveTags = resolve; }));
  const pending = loadTags();
  disconnect();
  setRepoConfig({ ...config });
  resolveTags(['old-tag']);
  await pending;
  expect(useWorkspace.getState().tags).toEqual([]);
});
