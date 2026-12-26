export function formatCompactTokens(n: number | undefined): string {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}k`;
  return String(Math.round(n));
}

export function formatExactTokens(n: number | undefined): string {
  if (!n || n <= 0) return '0';
  return Math.round(n).toLocaleString('en-US');
}

export function formatDuration(ms: number | undefined): string {
  if (!ms || ms <= 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}m ${rem}s`;
}

export function formatSpeed(tokPerSec: number | undefined): string {
  if (!tokPerSec || tokPerSec <= 0) return '—';
  return `${tokPerSec.toFixed(1)} tok/s`;
}
