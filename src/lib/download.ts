export type CsvCol<T> = { key?: string; label: string; csv?: ((r: T) => unknown) | false };

export const download = (name: string, data: BlobPart, type = 'text/csv') => {
  const blob = new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
};

export const toCsv = <T,>(rows: T[], cols: CsvCol<T>[]) => {
  const q = (v: unknown) => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const val = (r: T, c: CsvCol<T>) => (typeof c.csv === 'function' ? c.csv(r) : c.key ? (r as Record<string, unknown>)[c.key] : '');
  return [cols.map((c) => q(c.label)).join(',')].concat(rows.map((r) => cols.map((c) => q(val(r, c))).join(','))).join('\n');
};
