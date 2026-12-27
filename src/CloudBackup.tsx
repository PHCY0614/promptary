import { useEffect, useState, type RefObject } from "react";
import type { Store } from "./store";
import { mergeBackup, parseBackup, type BackupBundle } from "./backup";
import { connect, loadGoogle, readAccount, disconnect, type CloudAccount } from "./cloud/account";
import { downloadBackup, findBackup, needsConfirm, rememberVersion, uploadBackup, type CloudBackupFile } from "./cloud/drive";
import { ErrorCode, translateError, useLocale } from "./i18n";

/** 「管理 → 雲端備份」的內容。外層視窗與焦點由 ImportBackup 管理；lock 為 true 時不可關閉。 */
export default function CloudBackup({ store, lock, onClose }: { store: Store; lock: RefObject<boolean>; onClose: () => void }) {
  const { locale, t } = useLocale();
  const [account, setAccount] = useState<CloudAccount | null>(readAccount);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [overwrite, setOverwrite] = useState<CloudBackupFile | null>(null);
  const [pending, setPending] = useState<{ file: CloudBackupFile; bundle: BackupBundle } | null>(null);
  const preview = pending ? mergeBackup(store.collections, pending.bundle.collections) : null;

  // Google 視窗必須在點擊當下打開，所以授權程式要先載入好。
  useEffect(() => {
    let active = true;
    loadGoogle().then(
      () => { if (active) setReady(true); },
      () => { if (active) setMessage(translateError(ErrorCode.cloudOffline, t)); },
    );
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<string>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try { setMessage(await action()); }
    catch (error) { setMessage(translateError(error instanceof Error ? error.message : ErrorCode.cloudFailed, t)); }
    finally { lock.current = false; setBusy(false); }
  }

  const link = () => run(async () => { setAccount(await connect()); return ""; });

  const backup = (confirmed: boolean) => run(async () => {
    setPending(null);
    await connect();
    const existing = await findBackup();
    if (!confirmed && needsConfirm(existing, store.collections.length)) { setOverwrite(existing); return ""; }
    const { zip, count } = await store.createCloudBackup();
    const saved = await uploadBackup(existing, zip, count);
    rememberVersion(saved);
    setOverwrite(null);
    return t.cloudBackupDone(count);
  });

  const restore = () => run(async () => {
    setOverwrite(null); setPending(null);
    await connect();
    const file = await findBackup();
    if (!file) return t.cloudEmpty;
    setPending({ file, bundle: await parseBackup(await downloadBackup(file)) });
    return "";
  });

  const confirmRestore = () => run(async () => {
    const result = await store.importData(pending!.bundle);
    if (!result) throw new Error(ErrorCode.importSaveFailed);
    rememberVersion(pending!.file);
    setPending(null);
    return t.importComplete(result.added, result.updated, result.kept);
  });

  const describe = (file: CloudBackupFile) => t.cloudFileInfo(
    new Date(file.modifiedTime).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }),
    Number(file.appProperties?.collections ?? 0),
  );
  const primary = "text-xs bg-accent text-on-accent-strong rounded px-3 py-2 disabled:opacity-50";
  const secondary = "text-xs text-text border border-border-muted bg-surface-action hover:bg-surface-action-hover rounded px-3 py-2 disabled:opacity-50";

  return <>
    <h2 className="mb-3 text-sm font-bold">{t.cloudBackup}</h2>
    <p className="mb-3 text-xs leading-relaxed text-text-muted">
      {t.cloudHelp}{" "}
      <a href={`${import.meta.env.BASE_URL}privacy.html`} target="_blank" rel="noopener noreferrer" className="underline">{t.cloudPrivacy}</a>
    </p>
    {account
      ? <>
        <p className="mb-4 flex flex-wrap items-center gap-x-3 text-xs">
          <span className="min-w-0 break-all">{account.email}</span>
          <button type="button" disabled={busy} onClick={() => { disconnect(); setAccount(null); setPending(null); setOverwrite(null); setMessage(""); }} className="py-1 text-text-muted underline disabled:opacity-50">{t.cloudDisconnect}</button>
        </p>
        {!overwrite && !pending && <div className="flex flex-wrap gap-3">
          <button type="button" disabled={busy || !ready || store.collections.length === 0} onClick={() => void backup(false)} className={primary}>{t.cloudBackupNow}</button>
          <button type="button" disabled={busy || !ready} onClick={() => void restore()} className={secondary}>{t.cloudRestore}</button>
        </div>}
      </>
      : <button type="button" disabled={busy || !ready} onClick={() => void link()} className={primary}>{t.cloudConnect}</button>}

    {overwrite && <div role="alert">
      <p className="text-xs leading-relaxed">{describe(overwrite)}</p>
      <p className="mt-1 text-xs leading-relaxed text-danger-muted">{t.cloudOverwriteWarning(store.collections.length)}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => void restore()} className={primary}>{t.cloudRestoreFirst}</button>
        <button type="button" disabled={busy} onClick={() => void backup(true)} className={secondary}>{t.cloudOverwrite}</button>
        <button type="button" disabled={busy} onClick={() => setOverwrite(null)} className="p-2 text-xs text-text-muted">{t.cancel}</button>
      </div>
    </div>}

    {pending && preview && <div>
      <p className="text-xs leading-relaxed">{describe(pending.file)}</p>
      <p className="mt-2">{t.importPreview(pending.bundle.collections.length, preview.added, preview.updated, preview.kept)}</p>
      <p className="mt-1 text-xs text-text-muted">{t.importHelp}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => void confirmRestore()} className={primary}>{t.cloudConfirmRestore}</button>
        <button type="button" disabled={busy} onClick={() => setPending(null)} className="p-2 text-xs text-text-muted">{t.cancel}</button>
      </div>
    </div>}

    <p role="status" className="mt-4 min-h-4 text-xs text-accent-notice">{busy ? t.processing : message}</p>
    <div className="mt-2 flex justify-end">
      <button autoFocus type="button" disabled={busy} onClick={onClose} className="p-2 text-xs text-text-muted">{t.close}</button>
    </div>
  </>;
}
