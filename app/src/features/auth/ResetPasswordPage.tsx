import { KeyRound } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { completePasswordReset, describeAccountError } from "../../lib/blocks/auth";
import { useT } from "../../lib/i18n/LocalizationProvider";
import { Alert } from "../../shared/ui/Alert";

// Landing page for IAM's emailed reset link when the tenant hosts account
// actions on the app's own domain (isOidcEnabled: false). The link carries
// ?code=...&lang=...; the code is single-use and only spent on submit.
export function ResetPasswordPage({ code, onNavigate }: { code?: string; onNavigate: (path: string) => void }) {
  const { t } = useT();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [logoutAll, setLogoutAll] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [done, setDone] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!code) return;
    if (password !== confirm) {
      setError(t("auth.reset.mismatch"));
      return;
    }

    setError(undefined);
    setPending(true);
    try {
      await completePasswordReset(code, password, logoutAll);
      setDone(true);
    } catch (caught) {
      setError(describeAccountError(caught));
    } finally {
      setPending(false);
    }
  }

  const brand = <div className="auth-brand"><span className="brand-mark"><img src="/logo.svg" alt="" width={20} height={20} /></span><span>{t("app.name")}</span></div>;

  if (done) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          {brand}
          <h2>{t("auth.reset.doneTitle")}</h2>
          <p>{t("auth.reset.done")}</p>
          <button className="primary-button auth-submit" onClick={() => onNavigate("/login")}>{t("auth.back")}</button>
        </div>
      </div>
    );
  }

  if (!code) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          {brand}
          <h2>{t("auth.reset.title")}</h2>
          <Alert tone="error">{t("auth.reset.missingCode")}</Alert>
          <button className="primary-button auth-submit" onClick={() => onNavigate("/forgot-password")}>{t("auth.reset.requestNew")}</button>
          <button className="link-button auth-link" onClick={() => onNavigate("/login")}>{t("auth.back")}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        {brand}
        <form className="auth-form" onSubmit={handleSubmit}>
          <h2>{t("auth.reset.title")}</h2>
          <p>{t("auth.reset.subtitle")}</p>
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="field">
            <label className="field-label" htmlFor="reset-password">{t("auth.reset.password")}</label>
            <input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              autoFocus
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="reset-confirm">{t("auth.reset.confirm")}</label>
            <input
              id="reset-confirm"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
          <label className="auth-check">
            <input type="checkbox" checked={logoutAll} onChange={(event) => setLogoutAll(event.target.checked)} />
            <span>{t("auth.reset.logoutAll")}</span>
          </label>
          <button className="primary-button auth-submit" type="submit" disabled={pending || !password || !confirm}>
            <KeyRound size={18} /> {pending ? t("auth.reset.saving") : t("auth.reset.submit")}
          </button>
          <button className="link-button auth-link" type="button" onClick={() => onNavigate("/forgot-password")}>{t("auth.reset.requestNew")}</button>
        </form>
      </div>
    </div>
  );
}
