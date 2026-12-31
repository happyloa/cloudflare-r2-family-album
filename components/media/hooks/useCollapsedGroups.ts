import { useEffect, useState } from 'react';

const STORAGE_KEY = 'familyAlbum.folderGroups.collapsed';

export type CollapsedGroups = Record<string, boolean>;

/** useCollapsedGroups Hook: 記住根目錄各年份的收合狀態，重新整理或換資料夾後仍然有效。 */
export function useCollapsedGroups() {
  const [collapsedGroups, setCollapsedGroups] = useState<CollapsedGroups>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(collapsedGroups));
    } catch {
      /* 忽略（無痕模式等情況） */
    }
  }, [collapsedGroups]);

  return [collapsedGroups, setCollapsedGroups] as const;
}
