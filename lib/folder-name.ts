// 日期後面若還接著範圍（例如 2026-03-06~03-10京都），拆開反而難讀，整個名稱照原樣顯示。
const DATE_PREFIX = /^(\d{4})([-./])(\d{1,2})\2(\d{2}|\d(?!\d))(?![~～–—-]\s*\d)/;
const COMPACT_DATE_PREFIX = /^(\d{4})(\d{2})(\d{2})(?!\d)(?![~～–—-]\s*\d)/;
const LEADING_SEPARATORS = /^[\s_、，,·-]+/;

export type FolderLabel = { title: string; date: string | null };

/** 把「2026-03-06京都賞櫻」拆成標題與日期，只用於顯示與排序；名稱本身不變。 */
export function parseFolderName(name: string): FolderLabel {
  const separated = DATE_PREFIX.exec(name);
  const matched = separated ?? COMPACT_DATE_PREFIX.exec(name);
  if (!matched) return { title: name, date: null };
  const [year, month, day] = separated ? [separated[1], separated[3], separated[4]] : matched.slice(1);
  const title = name.slice(matched[0].length).replace(LEADING_SEPARATORS, '').trimEnd();
  if (!title) return { title: name, date: null };

  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  // Date 會把 2 月 30 日進位成 3 月，對不上就不是日期。
  if (parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) return { title: name, date: null };
  return { title, date: parsed.toISOString().slice(0, 10) };
}

/** 2026-03-06 → 2026年3月6日；年份已經寫在分組標題時可省略。 */
export function formatFolderDate(date: string, { year = true } = {}) {
  const [y, m, d] = date.split('-').map(Number);
  return `${year ? `${y}年` : ''}${m}月${d}日`;
}
