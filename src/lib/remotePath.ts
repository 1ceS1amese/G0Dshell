/** POSIX remote path helpers shared by SFTP browser, terminal drawer and mock IPC. */

export function normalizeRemotePath(input: string): string {
  const raw = (input ?? "").trim();
  if (!raw) return "/";
  const prefixed = raw.startsWith("/") ? raw : `/${raw}`;
  const parts: string[] = [];
  for (const seg of prefixed.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return `/${parts.join("/")}`;
}

export function joinRemotePath(dir: string, name: string): string {
  const base = normalizeRemotePath(dir);
  return normalizeRemotePath(base === "/" ? `/${name}` : `${base}/${name}`);
}

export function parentRemotePath(path: string): string {
  const normalized = normalizeRemotePath(path);
  if (normalized === "/") return "/";
  const idx = normalized.lastIndexOf("/");
  return idx <= 0 ? "/" : normalized.slice(0, idx);
}

export function remoteBaseName(path: string): string {
  const normalized = normalizeRemotePath(path);
  if (normalized === "/") return "/";
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

export function formatModeOctal(mode: number): string {
  const bits = Number.isFinite(mode) ? mode & 0o777 : 0;
  return bits.toString(8).padStart(4, "0");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatMtime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export interface RemoteBreadcrumb {
  label: string;
  path: string;
}

export function remoteBreadcrumbs(path: string): RemoteBreadcrumb[] {
  const normalized = normalizeRemotePath(path);
  const crumbs: RemoteBreadcrumb[] = [{ label: "/", path: "/" }];
  if (normalized === "/") return crumbs;
  const parts = normalized.slice(1).split("/");
  let acc = "";
  for (const part of parts) {
    acc += `/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

export function basenameFromLocalPath(localPath: string): string {
  const trimmed = localPath.trim().replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}
