// 日期後面若還接著範圍（例如 2026-03-06~03-10京都），拆開反而難讀，整個名稱照原樣顯示。
const DATED_NAME = /^(\d{4})([-./])(\d{1,2})\2(\d{1,2})(?![~～–—-]\s*\d)[\s_、，,·-]*(\S.*)$/u;
const COMPACT_DATED_NAME = /^(\d{4})(\d{2})(\d{2})(?!\d)(?![~～–—-]\s*\d)[\s_、，,·-]*(\S.*)$/u;

export type FolderLabel = { title: string; date: string | null };

/** 把「2026-03-06京都賞櫻」拆成標題與日期，只用於顯示與排序；名稱本身不變。 */
export function parseFolderName(name: string): FolderLabel {
  const separated = DATED_NAME.exec(name);
  const [year, month, day, title] = separated
    ? [separated[1], separated[3], separated[4], separated[5]]
    : (COMPACT_DATED_NAME.exec(name)?.slice(1) ?? []);
  if (!year || !title) return { title: name, date: null };

  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  // Date 會把 2 月 30 日進位成 3 月，對不上就不是日期。
  if (parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) return { title: name, date: null };
  return { title: title.trim(), date: parsed.toISOString().slice(0, 10) };
}

/** 2026-03-06 → 2026年3月6日；年份已經寫在分組標題時可省略。 */
export function formatFolderDate(date: string, { year = true } = {}) {
  const [y, m, d] = date.split('-').map(Number);
  return `${year ? `${y}年` : ''}${m}月${d}日`;
}
