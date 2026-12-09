import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { AuthLayout } from "@/components/auth/auth-layout";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/components/auth/account-provider";
import { accountApi } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";

export const Route = createFileRoute("/verify-email")({
  head: () => ({ meta: [{ title: "Verify email · CipherChat" }] }),
  component: VerifyEmail,
});

function VerifyEmail() {
  const account = useAccount();
  const [email, setEmail] = useState(account.verification?.email ?? "");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<"verify" | "send" | null>(null);
  const [verified, setVerified] = useState(false);
  const [cooldown, setCooldown] = useState(account.verification?.codeSent ? 60 : 0);
  const [feedback, setFeedback] = useState(account.verification?.codeSent
    ? "Check your inbox for the six-digit code."
    : account.verification ? "We couldn’t send your code. Request a new one below." : "");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!cooldown) return;
    const timeout = window.setTimeout(() => setCooldown(seconds => seconds - 1), 1000);
    return () => window.clearTimeout(timeout);
  }, [cooldown]);

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("verify");
    setError("");
    try {
      await accountApi.verifyEmail(email, code);
      account.setVerification(null);
      setVerified(true);
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setPending(null);
    }
  }

  async function resend(button: HTMLButtonElement) {
    const input = button.form?.elements.namedItem("email");
    if (!(input instanceof HTMLInputElement) || !input.reportValidity()) return;
    setPending("send");
    setError("");
    try {
      await accountApi.requestVerification(email);
      setCooldown(60);
      setFeedback("If this account needs verification, check your inbox and spam folder for the code.");
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setPending(null);
    }
  }

  return (
    <AuthLayout>
        <Link to="/login" className="auth-back"><ArrowLeft size={15} /> Back to sign in</Link>
        <h1>{verified ? "Email verified" : "Verify your email"}</h1>
        {verified && <p className="auth-summary">You can now sign in.</p>}
        {!verified && <p className="auth-summary">Enter the six-digit code from your email. It expires after 10 minutes.</p>}
        {!verified && <form onSubmit={verify} className="auth-form" aria-busy={pending !== null}>
          <label className="form-field">Email address
            <input name="email" value={email} onChange={event => setEmail(event.target.value)} type="email" required autoComplete="email" />
          </label>
          <label className="form-field">Verification code
            <input className="verification-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" required />
          </label>
          <Button type="submit" disabled={pending !== null || code.length !== 6}>
            {pending === "verify" ? "Verifying…" : "Verify email"}
          </Button>
          <Button variant="outline" disabled={pending !== null || cooldown > 0} onClick={event => void resend(event.currentTarget)}>
            {cooldown ? `Resend in ${cooldown}s` : pending === "send" ? "Requesting…" : "Send a new code"}
          </Button>
          {error && <p role="alert" className="auth-message auth-message-error">{error}</p>}
          {feedback && <p role="status" className="auth-message">{feedback}</p>}
        </form>}
        {verified && <Button asChild><Link to="/login">Continue to sign in</Link></Button>}
    </AuthLayout>
  );
}
