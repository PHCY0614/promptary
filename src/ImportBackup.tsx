import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import CloudBackup from "./CloudBackup";
import HintBubble from "./HintBubble";
import { cloudEnabled } from "./cloud/config";
import type { Store } from "./store";
import { MAX_ZIP_BYTES, mergeBackup, parseBackup, type BackupBundle } from "./backup";
import { ErrorCode, translateError, useLocale } from "./i18n";
import { formatStorageUsage, readLocalStorageStatus, type LocalStorageStatus } from "./storagePersistence";

type Dialog = "import" | "cloud" | "clear" | "storage" | null;

export default function ImportBackup({
  store,
  buttonClassName = "px-2.5",
  hint,
  onHintDismiss,
}: {
  store: Store;
  buttonClassName?: string;
  hint?: string;
  onHintDismiss?: () => void;
}) {
  const { locale, t } = useLocale();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pending, setPending] = useState<BackupBundle | null>(null);
  const [message, setMessage] = useState<{ code: string; added?: number; updated?: number; kept?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [storageStatus, setStorageStatus] = useState<LocalStorageStatus | null>(null);
  const lock = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const manageButton = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const preview = pending ? mergeBackup(store.collections, pending.collections) : null;

  useEffect(() => {
    if (!menuOpen) return;
    const closeMenu = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [menuOpen]);

  useEffect(() => {
    if (dialog !== "storage") return;
    let active = true;
    setStorageStatus(null);
    void readLocalStorageStatus().then((status) => {
      if (active) setStorageStatus(status);
    });
    return () => { active = false; };
  }, [dialog]);

  function openDialog(next: Exclude<Dialog, null>) {
    setMenuOpen(false);
    setDialog(next);
    if (next === "import") {
      setPending(null);
      setMessage(null);
      setFileName("");
    }
  }

  function closeDialog() {
    if (lock.current) return;
    setDialog(null);
    requestAnimationFrame(() => manageButton.current?.focus());
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { closeDialog(); return; }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex='-1'])"
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  // 僅讀取本機檔案；預覽不寫入，使用者確認後才提交至 IndexedDB。
  async function read(file?: File) {
    if (!file || lock.current) return;
    lock.current = true; setBusy(true); setPending(null); setMessage(null);
    try {
      if (file.size > MAX_ZIP_BYTES) throw new Error(ErrorCode.importZipTooLarge);
      setPending(await parseBackup(file));
    } catch (error) {
      setMessage({ code: error instanceof Error ? error.message : ErrorCode.importReadFailed });
    } finally { lock.current = false; setBusy(false); }
  }

  async function submitImport() {
    if (!pending || lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const result = await store.importData(pending);
      if (result) {
        setMessage({ code: "importComplete", added: result.added, updated: result.updated, kept: result.kept });
        setPending(null);
      } else setMessage({ code: ErrorCode.importSaveFailed });
    } catch {
      setMessage({ code: ErrorCode.importFailed });
    } finally { lock.current = false; setBusy(false); }
  }

  async function submitClear() {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      if (await store.clearData()) {
        setDialog(null);
        requestAnimationFrame(() => manageButton.current?.focus());
      }
    } finally { lock.current = false; setBusy(false); }
  }

  const flash = message
    ? message.code === "importComplete"
      ? t.importComplete(message.added ?? 0, message.updated ?? 0, message.kept ?? 0)
      : translateError(message.code, t)
    : "";
  const storageUsed = formatStorageUsage(storageStatus?.usage ?? null, locale);

  return <>
    <div ref={menuRef} className="relative z-40 shrink-0" onKeyDown={(event) => {
      if (event.key === "Escape") { setMenuOpen(false); manageButton.current?.focus(); }
    }}>
      <button ref={manageButton} type="button" aria-haspopup="true" aria-expanded={menuOpen} onClick={() => { if (hint) onHintDismiss?.(); setMenuOpen((current) => !current); }} className={`whitespace-nowrap bg-surface ${buttonClassName} py-1.5 text-xs border rounded-lg ${hint ? "border-accent text-accent-text" : "border-border text-text-muted"}`}>
        {t.manage}{" "}<span aria-hidden="true" className={`inline-block text-xs transition-transform duration-150 motion-reduce:transition-none ${menuOpen ? "rotate-180" : ""}`}>▾</span>
      </button>
      {hint && <HintBubble text={hint} onDismiss={onHintDismiss} />}
      {menuOpen && <div className="absolute right-0 top-full mt-1 min-w-full rounded-lg border border-border bg-surface p-1 shadow-xl">
        <button type="button" onClick={() => { setMenuOpen(false); void store.exportData(); }} className="w-full whitespace-nowrap text-left px-1.5 py-2 text-xs text-text hover:bg-border rounded">{t.exportAction}</button>
        <button type="button" onClick={() => openDialog("import")} className="w-full whitespace-nowrap text-left px-1.5 py-2 text-xs text-text hover:bg-border rounded">{t.importAction}</button>
        {cloudEnabled && <button type="button" onClick={() => openDialog("cloud")} className="w-full whitespace-nowrap text-left px-1.5 py-2 text-xs text-text hover:bg-border rounded">{t.cloudBackup}</button>}
        <button type="button" onClick={() => openDialog("clear")} className="w-full whitespace-nowrap text-left px-1.5 py-2 text-xs text-danger-muted hover:bg-border rounded">{t.clearAction}</button>
        <button type="button" onClick={() => openDialog("storage")} className="w-full whitespace-nowrap text-left px-1.5 py-2 text-xs text-text hover:bg-border rounded">{t.storageAction}</button>
      </div>}
    </div>

    {dialog && createPortal(<div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onKeyDown={handleDialogKeyDown}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-label={dialog === "import" ? t.importBackup : dialog === "cloud" ? t.cloudBackup : dialog === "clear" ? t.clearData : t.localData} className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl bg-surface border border-border p-5 text-sm text-text">
        {dialog === "import" && <>
          <h2 className="mb-3 text-sm font-bold">{t.importBackup}</h2>
          <p className="text-xs text-text-muted mb-3">{t.importHelp}</p>
          <input ref={fileInput} aria-label={t.chooseBackupZip} type="file" accept=".zip,application/zip" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) { setFileName(file.name); void read(file); } event.target.value = ""; }} className="hidden" />
          <div className="flex flex-wrap items-center gap-3">
            <button autoFocus type="button" disabled={busy} onClick={() => fileInput.current?.click()} className="shrink-0 rounded-lg border border-border-muted bg-surface-action px-2.5 py-1.5 text-xs text-text hover:bg-surface-action-hover disabled:opacity-50">{fileName ? t.changeFile : t.chooseBackupFile}</button>
            <span className="min-w-0 break-all text-xs text-text-muted">{fileName || t.noFileChosen}</span>
          </div>
          {preview && <p className="mt-4">{t.importPreview(pending!.collections.length, preview.added, preview.updated, preview.kept)}</p>}
          {flash && <p role="status" className="mt-4 text-xs text-accent-notice">{flash}</p>}
          <div className="mt-5 flex justify-end gap-3">
            <button disabled={busy} onClick={closeDialog} className="text-xs text-text-muted p-2">{t.close}</button>
            {pending && <button disabled={busy} onClick={() => void submitImport()} className="text-xs bg-accent text-on-accent-strong rounded px-3 py-2 disabled:opacity-50">{busy ? t.processing : t.confirmImport}</button>}
          </div>
        </>}

        {dialog === "cloud" && <CloudBackup store={store} lock={lock} onClose={closeDialog} />}

        {dialog === "clear" && <>
          <h2 className="mb-3 text-sm font-bold">{t.clearData}</h2>
          <p className="text-xs text-text-muted">{t.clearDataHelp}</p>
          <div className="mt-5 flex justify-end gap-3">
            <button autoFocus type="button" disabled={busy} onClick={closeDialog} className="px-2 py-1 text-xs text-text-muted border border-border rounded font-ui hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50">{t.cancel}</button>
            <button type="button" disabled={busy} onClick={() => void submitClear()} className="px-2 py-1 text-xs bg-danger text-white rounded font-ui hover:bg-danger-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger disabled:opacity-50">{busy ? t.clearing : t.confirm}</button>
          </div>
        </>}

        {dialog === "storage" && <>
          <h2 className="mb-4 text-sm font-bold">{t.localData}</h2>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-3 text-xs">
            <dt className="text-text-muted">{t.storageUsed}</dt>
            <dd className="text-right font-technical tabular-nums">{storageStatus ? storageUsed ?? t.storageUnavailable : t.loadingStorage}</dd>
            <dt className="text-text-muted">{t.dataProtection}</dt>
            <dd className="text-right">{storageStatus ? storageStatus.persisted === true ? t.storageEnabled : storageStatus.persisted === false ? t.storageNotEnabled : t.storageUnavailable : t.loadingStorage}</dd>
          </dl>
          <div className="mt-5 flex justify-end">
            <button autoFocus type="button" onClick={closeDialog} className="text-xs text-text-muted p-2">{t.close}</button>
          </div>
        </>}
      </section>
    </div>, document.body)}
  </>;
}
