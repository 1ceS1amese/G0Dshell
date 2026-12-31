import { useEffect, useRef, useState } from "react";
import {
  Check,
  Download,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import { useHostsStore } from "../../stores/hosts";
import { useSettingsStore } from "../../stores/settings";
import { useUiStore } from "../../stores/ui";
import {
  exportEncryptedBackup,
  importEncryptedBackup,
  type BackupImportSummary,
} from "../../lib/ipc";
import { themeRegistry } from "../../theme";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const sectionTitle = "text-[12px] font-semibold tracking-wide text-ink-muted";
const inputCls =
  "h-9 w-24 px-3 rounded-xl bg-canvas border border-line text-[13px] text-ink tnum focus:border-info outline-none transition-colors";
const fieldCls =
  "h-9 px-3 rounded-xl bg-surface border border-line text-[13px] text-ink outline-none focus:border-info transition-colors";
const smallBtn =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-line text-[12px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors";
const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-xl border border-info/35 bg-info/18 text-[13px] text-info font-medium hover:bg-info/25 disabled:opacity-40 transition-colors";
const ghostBtn =
  "inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors";
const errorBox =
  "text-[12.5px] text-danger bg-danger/10 border border-danger/40 rounded-xl px-3 py-2";
const okBox =
  "text-[12.5px] text-ok bg-ok/10 border border-ok/40 rounded-xl px-3 py-2";

function ToggleRow({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border border-line rounded-xl bg-canvas px-3.5 py-3">
      <div className="min-w-0">
        <p className="text-[13px] text-ink">{label}</p>
        <p className="text-[12px] text-ink-muted leading-relaxed mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-40 ${
          checked ? "bg-info/25 border-info" : "bg-canvas border-line"
        }`}
        onClick={() => onChange(!checked)}
      >
        <span
          className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full transition-all ${
            checked ? "bg-info" : "bg-ink-muted"
          }`}
          style={{ left: checked ? 18 : 2 }}
        />
      </button>
    </div>
  );
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const settings = useSettingsStore((s) => s.settings);
  const themes = useSettingsStore((s) => s.themes);
  const activeThemeId = useSettingsStore((s) => s.activeThemeId);
  const themesDir = useSettingsStore((s) => s.themesDir);
  const themeNotice = useSettingsStore((s) => s.themeNotice);
  const applyThemeId = useSettingsStore((s) => s.applyThemeId);
  const importThemeFile = useSettingsStore((s) => s.importThemeFile);
  const refreshThemes = useSettingsStore((s) => s.refreshThemes);
  const removeThemeFile = useSettingsStore((s) => s.removeThemeFile);
  const openThemesFolder = useSettingsStore((s) => s.openThemesFolder);
  const resetThemeToDefault = useSettingsStore((s) => s.resetThemeToDefault);
  const syncAutostart = useSettingsStore((s) => s.syncAutostart);
  const toggleAutostart = useSettingsStore((s) => s.toggleAutostart);
  const patchSettings = useSettingsStore((s) => s.patchSettings);
  const consumeSettingsSection = useUiStore((s) => s.consumeSettingsSection);

  const knownHosts = useHostsStore((s) => s.knownHosts);
  const refreshKnownHosts = useHostsStore((s) => s.refreshKnownHosts);
  const removeKnownHost = useHostsStore((s) => s.removeKnownHost);

  const [dashboardPoll, setDashboardPoll] = useState(String(settings.dashboardPollSec));
  const [workbenchPoll, setWorkbenchPoll] = useState(String(settings.workbenchPollSec));
  const [importError, setImportError] = useState<string | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [desktopError, setDesktopError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const themeSectionRef = useRef<HTMLElement | null>(null);
  const desktopSectionRef = useRef<HTMLElement | null>(null);
  const backupSectionRef = useRef<HTMLElement | null>(null);

  const [backupPass, setBackupPass] = useState("");
  const [backupConfirm, setBackupConfirm] = useState("");
  const [backupExporting, setBackupExporting] = useState(false);
  const [backupExportError, setBackupExportError] = useState<string | null>(null);
  const [backupExportNotice, setBackupExportNotice] = useState<string | null>(null);
  const [backupJson, setBackupJson] = useState("");
  const [backupFileName, setBackupFileName] = useState<string | null>(null);
  const [importPass, setImportPass] = useState("");
  const [importReplace, setImportReplace] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importBackupError, setImportBackupError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<BackupImportSummary | null>(null);
  const backupFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setDashboardPoll(String(settings.dashboardPollSec));
    setWorkbenchPoll(String(settings.workbenchPollSec));
    setImportError(null);
    setBackupPass("");
    setBackupConfirm("");
    setBackupExportError(null);
    setBackupExportNotice(null);
    setBackupJson("");
    setBackupFileName(null);
    setImportPass("");
    setImportReplace(false);
    setImportBackupError(null);
    setImportSummary(null);
    setDesktopError(null);
    void refreshThemes();
    void refreshKnownHosts();
    void syncAutostart();
    const section = consumeSettingsSection();
    if (section) {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const target =
            section === "themes"
              ? themeSectionRef.current
              : section === "desktop"
                ? desktopSectionRef.current
                : backupSectionRef.current;
          target?.scrollIntoView({ block: "start" });
        });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const activeTheme = themeRegistry.getTheme(activeThemeId);

  const handleFile = async (file: File | null) => {
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      await importThemeFile(file.name, text);
      void refreshThemes();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const savePolling = async () => {
    const d = Math.max(2, Math.min(120, Number.parseInt(dashboardPoll, 10) || 4));
    const w = Math.max(1, Math.min(60, Number.parseInt(workbenchPoll, 10) || 2));
    setDashboardPoll(String(d));
    setWorkbenchPoll(String(w));
    await patchSettings({ dashboardPollSec: d, workbenchPollSec: w });
  };

  const handleDeleteTheme = async (fileName: string) => {
    setImportError(null);
    try {
      await removeThemeFile(fileName);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAutostartToggle = async (next: boolean) => {
    setDesktopError(null);
    setAutostartBusy(true);
    try {
      await toggleAutostart(next);
    } catch (err) {
      setDesktopError(err instanceof Error ? err.message : String(err));
    } finally {
      setAutostartBusy(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupExportError(null);
    setBackupExportNotice(null);
    if (backupPass.length < 8) {
      setBackupExportError("备份口令至少需要 8 个字符。");
      return;
    }
    if (backupPass !== backupConfirm) {
      setBackupExportError("两次输入的口令不一致。");
      return;
    }
    setBackupExporting(true);
    try {
      const json = await exportEncryptedBackup(backupPass);
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
        d.getDate(),
      ).padStart(2, "0")}`;
      const fileName = `g0dshell-backup-${stamp}.json`;
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1200);
      setBackupExportNotice(`已导出 ${fileName}`);
      setBackupPass("");
      setBackupConfirm("");
    } catch (err) {
      setBackupExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupExporting(false);
    }
  };

  const handlePickBackupFile = async (file: File | null) => {
    if (!file) return;
    setImportBackupError(null);
    setImportSummary(null);
    try {
      const text = await file.text();
      setBackupJson(text);
      setBackupFileName(file.name);
    } catch (err) {
      setImportBackupError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportBackup = async () => {
    setImportBackupError(null);
    setImportSummary(null);
    if (!backupJson) {
      setImportBackupError("请先选择 .json 备份文件。");
      return;
    }
    if (importPass.length < 8) {
      setImportBackupError("备份口令至少需要 8 个字符。");
      return;
    }
    setImporting(true);
    try {
      const summary = await importEncryptedBackup(backupJson, importPass, importReplace);
      setImportSummary(summary);
      setImportPass("");
      await useHostsStore.getState().loadHosts();
      await useSettingsStore.getState().loadSettings();
      void refreshKnownHosts();
    } catch (err) {
      setImportBackupError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <DialogShell
      open={open}
      title="系统设置"
      subtitle="单一内置「深空曜石」主题 · 外部 JSON 主题缺失的字段会自动回退到默认值。"
      onClose={onClose}
      widthClass="w-[min(95vw,740px)]"
      footer={
        <button
          type="button"
          autoFocus
          className="h-9 px-4 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated transition-colors"
          onClick={onClose}
        >
          完成
        </button>
      }
    >
      <div className="flex flex-col gap-6">
        {/* 当前主题 */}
        <section ref={themeSectionRef} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>当前主题</h3>
            <button
              type="button"
              className={smallBtn}
              onClick={() => void resetThemeToDefault()}
              title="将当前主题重置为内置默认主题（深空曜石）"
            >
              <RotateCcw size={12} />
              恢复默认（深空曜石）
            </button>
          </div>
          <div className="flex items-center gap-3 border border-line rounded-xl bg-canvas px-3.5 py-3">
            <div className="flex items-center gap-1">
              {[
                activeTheme.ui.canvas,
                activeTheme.ui.surface,
                activeTheme.ui.elevated,
                activeTheme.ui.accentInfo,
                activeTheme.ui.accentOk,
                activeTheme.ui.accentWarn,
                activeTheme.ui.accentDanger,
              ].map((color, i) => (
                <span
                  key={i}
                  className="h-5 w-5 rounded-md border border-line"
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
            <div className="min-w-0">
              <p className="text-[13px] text-ink font-medium truncate">
                {activeTheme.name}{" "}
                <span className="text-ink-muted font-normal">· {activeTheme.id}</span>
              </p>
              <p className="text-[12px] text-ink-muted truncate">
                v{activeTheme.version} · {activeTheme.author} ·{" "}
                {activeTheme.colorScheme === "dark" ? "深色" : "浅色"}
              </p>
            </div>
          </div>
          <ul className="border border-line rounded-xl divide-y divide-line/60 overflow-hidden">
            {themes.map((theme) => {
              const active = theme.id === activeThemeId;
              const definition = theme.error ? null : themeRegistry.getTheme(theme.id);
              const swatchColors = definition
                ? [
                    { token: "canvas", color: definition.ui.canvas },
                    { token: "surface", color: definition.ui.surface },
                    { token: "accentInfo", color: definition.ui.accentInfo },
                    { token: "accentOk", color: definition.ui.accentOk },
                    { token: "accentWarn", color: definition.ui.accentWarn },
                    { token: "accentDanger", color: definition.ui.accentDanger },
                  ]
                : [];
              return (
                <li
                  key={theme.id}
                  className="flex items-center gap-2.5 px-3 py-2.5"
                >
                  {swatchColors.length > 0 ? (
                    <div className="flex items-center gap-0.5 shrink-0">
                      {swatchColors.map((swatch) => (
                        <span
                          key={swatch.token}
                          className="h-4 w-4 rounded-md border border-line"
                          style={{ backgroundColor: swatch.color }}
                          title={`${swatch.token}: ${swatch.color}`}
                        />
                      ))}
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    {theme.error ? (
                      <>
                        <p className="text-[13px] text-danger truncate">{theme.name}</p>
                        <p className="text-[12px] text-danger/90 truncate" title={theme.error}>
                          {theme.error}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-[13px] text-ink truncate">
                          {theme.name}{" "}
                          <span className="text-ink-muted text-[12px]">· {theme.id}</span>
                          {theme.builtin ? (
                            <span className="ml-2 text-[11.5px] px-1.5 py-0.5 rounded-md border border-line text-ink-muted">
                              内置
                            </span>
                          ) : (
                            <span className="ml-2 text-[11.5px] px-1.5 py-0.5 rounded-md border border-info/40 bg-info/10 text-info">
                              外部
                            </span>
                          )}
                        </p>
                        <p className="text-[12px] text-ink-muted truncate">
                          v{theme.version} · {theme.author}
                          {theme.fileName ? ` · ${theme.fileName}` : ""}
                        </p>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!theme.error ? (
                      active ? (
                        <span className="inline-flex items-center gap-1 text-[12px] text-ok">
                          <Check size={13} /> 使用中
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="h-8 px-3 rounded-[10px] border border-line text-[12px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                          onClick={() => void applyThemeId(theme.id)}
                        >
                          应用
                        </button>
                      )
                    ) : null}
                    {!theme.builtin && theme.fileName ? (
                      <button
                        type="button"
                        className="p-1.5 rounded-[10px] border border-line text-ink-muted hover:text-danger hover:bg-elevated transition-colors"
                        title={`删除外部主题 ${theme.fileName}`}
                        aria-label={`删除外部主题 ${theme.fileName}`}
                        onClick={() => void handleDeleteTheme(theme.fileName!)}
                      >
                        <Trash2 size={13} />
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {/* 主题扩展目录 */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>主题扩展目录</h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className={smallBtn}
                onClick={() => void openThemesFolder()}
                title="在系统文件管理器中打开外部主题目录"
              >
                <FolderOpen size={12} />
                打开主题目录
              </button>
              <button
                type="button"
                className={smallBtn}
                onClick={() => void refreshThemes()}
              >
                <RefreshCw size={12} />
                重新扫描
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 border border-line rounded-xl bg-canvas px-3 py-2.5">
            <FolderOpen size={14} className="text-ink-muted shrink-0" />
            <code className="text-[12px] font-mono-ui text-ink truncate" title={themesDir}>
              {themesDir || "—"}
            </code>
          </div>
          <p className="text-[12.5px] text-ink-muted leading-relaxed">
            将 <code className="font-mono-ui">*.json</code> 主题清单放入此目录（或在下方导入），然后点击「重新扫描」。
            任何缺失的界面、图表或终端颜色都会回退到「深空曜石」默认值；界面、图表与终端会即时生效。
          </p>
          <div className="flex items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void handleFile(file);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className={primaryBtn}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              导入主题 JSON…
            </button>
            {themeNotice ? (
              <span className="text-[12px] text-ink-muted truncate">{themeNotice}</span>
            ) : null}
          </div>
          {importError ? <p className={errorBox}>{importError}</p> : null}
          {themes.some((t) => t.error) ? (
            <ul className="text-[12px] text-danger flex flex-col gap-0.5">
              {themes
                .filter((t) => t.error)
                .map((t) => (
                  <li key={t.id}>
                    <span className="font-mono-ui">{t.fileName}</span>：{t.error}
                  </li>
                ))}
            </ul>
          ) : null}
        </section>

        {/* 桌面与工作区 */}
        <section ref={desktopSectionRef} className="flex flex-col gap-3">
          <h3 className={sectionTitle}>桌面与工作区</h3>
          <div className="flex flex-col gap-2">
            <ToggleRow
              label="关闭窗口时最小化到系统托盘"
              description="关闭窗口后让 G0Dshell 继续驻留在系统托盘；窗口隐藏时后台轮询与日志流会自动暂停。"
              checked={settings.minimizeToTray}
              onChange={(next) => void patchSettings({ minimizeToTray: next })}
            />
            <ToggleRow
              label="开机自启动 G0Dshell"
              description="管理当前用户的启动项（HKCU Run · G0Dshell），并与应用设置中的自启动开关保持同步。"
              checked={settings.autostart}
              disabled={autostartBusy}
              onChange={(next) => void handleAutostartToggle(next)}
            />
            <ToggleRow
              label="启动时恢复上次的标签页与分屏"
              description="自动保存工作区布局（标签页、当前标签、终端分屏与比例，约 400 毫秒防抖），并在下次启动时恢复。"
              checked={settings.restoreWorkspace}
              onChange={(next) => void patchSettings({ restoreWorkspace: next })}
            />
          </div>
          {desktopError ? <p className={errorBox}>{desktopError}</p> : null}
        </section>

        {/* 轮询间隔 */}
        <section className="flex flex-col gap-3">
          <h3 className={sectionTitle}>轮询间隔</h3>
          <div className="flex items-center gap-4 flex-wrap">
            <label className="flex items-center gap-2 text-[13px] text-ink">
              仪表盘
              <input
                className={inputCls}
                inputMode="numeric"
                value={dashboardPoll}
                onChange={(e) => setDashboardPoll(e.target.value.replace(/[^0-9]/g, ""))}
              />
              <span className="text-ink-muted text-[12px]">秒（默认 4）</span>
            </label>
            <label className="flex items-center gap-2 text-[13px] text-ink">
              工作台
              <input
                className={inputCls}
                inputMode="numeric"
                value={workbenchPoll}
                onChange={(e) => setWorkbenchPoll(e.target.value.replace(/[^0-9]/g, ""))}
              />
              <span className="text-ink-muted text-[12px]">秒（默认 2）</span>
            </label>
            <button type="button" className={ghostBtn} onClick={() => void savePolling()}>
              保存轮询设置
            </button>
          </div>
          <p className="text-[12px] text-ink-muted">
            窗口隐藏或最小化时，轮询会自动暂停。
          </p>
        </section>

        {/* 备份与恢复 */}
        <section ref={backupSectionRef} className="flex flex-col gap-3">
          <h3 className={sectionTitle}>备份与恢复（Argon2id + AES-256-GCM）</h3>
          <div className="grid gap-4 md:grid-cols-2">
            {/* 导出 */}
            <div className="border border-line rounded-xl bg-canvas p-4 flex flex-col gap-3 min-w-0">
              <div>
                <p className="text-[13px] font-medium text-ink">导出加密备份</p>
                <p className="text-[12px] text-ink-muted leading-relaxed mt-1">
                  将主机、已知主机密钥、端口转发预设、代码片段与系统设置打包为一个受口令保护的便携 JSON 文件。
                </p>
              </div>
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] text-ink-muted">备份口令（至少 8 位）</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={`${fieldCls} w-full`}
                  value={backupPass}
                  onChange={(e) => setBackupPass(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] text-ink-muted">确认口令</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={`${fieldCls} w-full`}
                  value={backupConfirm}
                  onChange={(e) => setBackupConfirm(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
              <button
                type="button"
                className={`${primaryBtn} w-full`}
                onClick={() => void handleExportBackup()}
                disabled={backupExporting}
              >
                <Download size={14} />
                {backupExporting ? "正在加密…" : "导出备份"}
              </button>
              {backupExportError ? <p className={errorBox}>{backupExportError}</p> : null}
              {backupExportNotice ? <p className={okBox}>{backupExportNotice}</p> : null}
            </div>

            {/* 导入 */}
            <div className="border border-line rounded-xl bg-canvas p-4 flex flex-col gap-3 min-w-0">
              <div>
                <p className="text-[13px] font-medium text-ink">导入加密备份</p>
                <p className="text-[12px] text-ink-muted leading-relaxed mt-1">
                  恢复此前导出的 .json 备份文件；导入时会在本地重新加密凭据。
                </p>
              </div>
              <input
                ref={backupFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  void handlePickBackupFile(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                onClick={() => backupFileRef.current?.click()}
              >
                <FolderOpen size={14} />
                {backupFileName ? backupFileName : "选择备份文件 .json…"}
              </button>
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] text-ink-muted">备份口令</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  className={`${fieldCls} w-full`}
                  value={importPass}
                  onChange={(e) => setImportPass(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] text-ink-muted">现有本地数据</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    aria-pressed={!importReplace}
                    className={`h-8 px-2 rounded-[10px] border text-[12px] transition-colors ${
                      !importReplace
                        ? "border-info/35 bg-info/15 text-info"
                        : "border-line text-ink-muted hover:text-ink hover:bg-elevated"
                    }`}
                    onClick={() => setImportReplace(false)}
                  >
                    合并
                  </button>
                  <button
                    type="button"
                    aria-pressed={importReplace}
                    className={`h-8 px-2 rounded-[10px] border text-[12px] transition-colors ${
                      importReplace
                        ? "border-danger/50 bg-danger/15 text-danger"
                        : "border-line text-ink-muted hover:text-ink hover:bg-elevated"
                    }`}
                    onClick={() => setImportReplace(true)}
                  >
                    覆盖
                  </button>
                </div>
                <span className="text-[12px] text-ink-muted">
                  {importReplace
                    ? "已有主机、已知主机密钥、端口转发预设与代码片段将被覆盖。"
                    : "导入的记录将按 id / 主机端口合并。"}
                </span>
              </div>
              <button
                type="button"
                className={`${primaryBtn} w-full`}
                onClick={() => void handleImportBackup()}
                disabled={importing}
              >
                <Upload size={14} />
                {importing ? "正在导入…" : "导入备份"}
              </button>
              {importBackupError ? <p className={errorBox}>{importBackupError}</p> : null}
              {importSummary ? (
                <div className={`${okBox} leading-relaxed`}>
                  已导入 {importSummary.hostsImported} 台主机、{importSummary.knownHostsImported}{" "}
                  条已知主机记录、{importSummary.portForwardsImported} 条端口转发预设、
                  {importSummary.snippetsImported} 条代码片段
                  {importSummary.settingsRestored ? "，并恢复系统设置" : ""}。
                </div>
              ) : null}
            </div>
          </div>
        </section>

        {/* 已知主机密钥 */}
        <section className="flex flex-col gap-3">
          <h3 className={sectionTitle}>已知主机密钥（首次连接校验）</h3>
          {knownHosts.length === 0 ? (
            <p className="text-[12.5px] text-ink-muted">
              暂无已信任的主机密钥。首次连接主机时，系统会要求你核对指纹。
            </p>
          ) : (
            <ul className="border border-line rounded-xl divide-y divide-line/60 overflow-hidden">
              {knownHosts.map((kh) => (
                <li key={kh.hostPort} className="flex items-center gap-2.5 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-mono-ui text-ink truncate">
                      {kh.hostPort} <span className="text-ink-muted">· {kh.keyType}</span>
                    </p>
                    <p
                      className="text-[11.5px] font-mono-ui text-ink-muted truncate"
                      title={kh.fingerprint}
                    >
                      {kh.fingerprint}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="p-1.5 rounded-[10px] text-ink-muted hover:text-danger hover:bg-elevated transition-colors"
                    title="删除此主机密钥"
                    aria-label="删除此主机密钥"
                    onClick={() => void removeKnownHost(kh.hostPort)}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </DialogShell>
  );
}
