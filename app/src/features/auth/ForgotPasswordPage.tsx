import { Mail } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { describeAccountError, requestPasswordReset } from "../../lib/blocks/auth";
import { useT } from "../../lib/i18n/LocalizationProvider";
import { Alert } from "../../shared/ui/Alert";

export function ForgotPasswordPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { t } = useT();
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [sentTo, setSentTo] = useState<string | undefined>();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;

    setError(undefined);
    setPending(true);
    try {
      await requestPasswordReset(trimmed);
      setSentTo(trimmed);
    } catch (caught) {
      setError(describeAccountError(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand"><span className="brand-mark"><img src="/logo.svg" alt="" width={20} height={20} /></span><span>{t("app.name")}</span></div>
        {sentTo ? (
          <>
            <h2>{t("auth.recover.sentTitle")}</h2>
            <Alert tone="info">{t("auth.recover.sent").replace("{email}", sentTo)}</Alert>
            <button className="primary-button auth-submit" onClick={() => onNavigate("/login")}>{t("auth.back")}</button>
            <button className="link-button auth-link" onClick={() => setSentTo(undefined)}>{t("auth.recover.again")}</button>
          </>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit}>
            <h2>{t("auth.recover.title")}</h2>
            <p>{t("auth.recover.subtitle")}</p>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <div className="field">
              <label className="field-label" htmlFor="recover-email">{t("auth.recover.email")}</label>
              <input
                id="recover-email"
                type="email"
                autoComplete="email"
                autoFocus
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <button className="primary-button auth-submit" type="submit" disabled={pending || !email.trim()}>
              <Mail size={18} /> {pending ? t("auth.recover.sending") : t("auth.recover.submit")}
            </button>
            <button className="link-button auth-link" type="button" onClick={() => onNavigate("/login")}>{t("auth.back")}</button>
          </form>
        )}
      </div>
    </div>
  );
}
