/** Formatting helpers shared by dashboard, workbench and terminal status bar. */

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exp;
  return `${value.toFixed(exp === 0 ? 0 : digits)} ${units[exp]}`;
}

export function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSec, 1)}/s`;
}

export function pct(used: number, total: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, (used / total) * 100));
}

export function formatPercent(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

export function formatLoad(load: [number, number, number] | undefined): string {
  if (!load) return "—";
  return load.map((n) => n.toFixed(2)).join("  ");
}

/**
 * Convert a raw procps/uptime style duration into concise Chinese.
 * Handles "280d 16h", "12 days, 4 hours", "23 days, 4:12", "41d 2:07" …
 * Unknown or already-Chinese strings are returned untouched.
 */
export function formatUptimeZh(raw: string | null | undefined): string {
  if (!raw) return "—";
  const text = raw.trim();
  if (!text) return "—";
  if (/[天时分]/.test(text)) return text;

  let days = 0;
  let hours = 0;
  let minutes = 0;
  let matched = false;
  let rest = text;

  const weekMatch = /(\d+)\s*weeks?\b/i.exec(rest);
  if (weekMatch) {
    days += Number(weekMatch[1]) * 7;
    matched = true;
    rest = rest.replace(weekMatch[0], " ");
  }

  const dayMatch = /(\d+)\s*(?:d|days?)\b/i.exec(rest);
  if (dayMatch) {
    days += Number(dayMatch[1]);
    matched = true;
    rest = rest.replace(dayMatch[0], " ");
  }

  const hhmm = /(\d{1,2}):(\d{2})/.exec(rest);
  if (hhmm) {
    hours = Number(hhmm[1]);
    minutes = Number(hhmm[2]);
    matched = true;
    rest = rest.replace(hhmm[0], " ");
  } else {
    const hourMatch = /(\d+)\s*(?:h|hrs?|hours?)\b/i.exec(rest);
    if (hourMatch) {
      hours = Number(hourMatch[1]);
      matched = true;
      rest = rest.replace(hourMatch[0], " ");
    }
    const minMatch = /(\d+)\s*(?:m|mins?|minutes?)\b/i.exec(rest);
    if (minMatch) {
      minutes = Number(minMatch[1]);
      matched = true;
    }
  }

  if (!matched) return text;

  if (days > 0) {
    if (hours > 0) return `${days}天 ${hours}时`;
    if (minutes > 0) return `${days}天 ${minutes}分`;
    return `${days}天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}时 ${minutes}分` : `${hours}时`;
  }
  return `${minutes}分`;
}

export interface ExpiryInfo {
  days: number;
  label: string;
  level: "ok" | "warn" | "danger" | "expired";
}

/** Countdown pill for a host expiry date (ISO-8601, e.g. "2027-06-01"). */
export function expiryInfo(expiresAt: string | null): ExpiryInfo | null {
  if (!expiresAt) return null;
  const ts = Date.parse(expiresAt);
  if (Number.isNaN(ts)) return null;
  const diffMs = ts - Date.now();
  const days = Math.ceil(diffMs / 86400_000);
  if (days < 0) {
    return { days, label: "已过期", level: "expired" };
  }
  if (days <= 7) {
    return { days, label: `剩 ${days} 天`, level: "danger" };
  }
  if (days <= 30) {
    return { days, label: `剩 ${days} 天`, level: "warn" };
  }
  return { days, label: `剩 ${days} 天`, level: "ok" };
}

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (!Number.isFinite(diff) || diff < 0) return "刚刚";
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return "刚刚";
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}

export function hostPortOf(record: { host: string; port: number }): string {
  const needsBrackets = record.host.includes(":") && !record.host.startsWith("[");
  return `${needsBrackets ? `[${record.host}]` : record.host}:${record.port}`;
}
