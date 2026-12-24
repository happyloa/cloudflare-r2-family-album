import { expect, it } from 'vitest';
import { groupFoldersByYear } from '@/components/media/FolderGrid';

it('groups folders by year from new to old, with undated folders last and names kept in order', () => {
  const folders = ['2024冬', '2024夏', '2025春', '2025秋', '家人'].map(name => ({ key: name, name }));
  expect(groupFoldersByYear(folders).map(([year, group]) => [year, group.map(folder => folder.name)])).toEqual([
    ['2025', ['2025春', '2025秋']], ['2024', ['2024冬', '2024夏']], ['其他', ['家人']],
  ]);
});
