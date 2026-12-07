export interface DiffLine {
  op: ' ' | '+' | '-';
  text: string;
}

/** A line diff by longest common subsequence; very large middles are shown as replaced. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (
    tail < x.length - head &&
    tail < y.length - head &&
    x[x.length - 1 - tail] === y[y.length - 1 - tail]
  )
    tail++;
  const m = x.slice(head, x.length - tail);
  const n = y.slice(head, y.length - tail);
  const mid: DiffLine[] = [];
  if (m.length * n.length > 4_000_000) {
    mid.push(
      ...m.map((t) => ({ op: '-' as const, text: t })),
      ...n.map((t) => ({ op: '+' as const, text: t })),
    );
  } else {
    const len = Array.from({ length: m.length + 1 }, () => new Uint32Array(n.length + 1));
    for (let i = m.length - 1; i >= 0; i--)
      for (let j = n.length - 1; j >= 0; j--)
        len[i][j] = m[i] === n[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    for (let i = 0, j = 0; i < m.length || j < n.length;) {
      if (i < m.length && j < n.length && m[i] === n[j]) {
        mid.push({ op: ' ', text: m[i] });
        i++;
        j++;
      } else if (i < m.length && (j >= n.length || len[i + 1][j] >= len[i][j + 1]))
        mid.push({ op: '-', text: m[i++] });
      else mid.push({ op: '+', text: n[j++] });
    }
  }
  const same = (t: string): DiffLine => ({ op: ' ', text: t });
  return [...x.slice(0, head).map(same), ...mid, ...x.slice(x.length - tail).map(same)];
}
