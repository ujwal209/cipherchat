import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { AuthLayout } from "./auth-layout";
import { useAccount } from "./account-provider";
import { accountApi, clearActionToken, readActionToken } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";
import { pendingGroupInvite } from "@/lib/social-api";
import { authPages, type AuthMode } from "@/lib/auth-pages";

function formSchema(mode: AuthMode) {
  return z.object({
    name: mode === "register" ? z.string().trim().min(2, "Enter your name.").max(60) : z.string(),
    username: mode === "register"
      ? z.string().trim().regex(/^[a-zA-Z0-9_]{3,24}$/, "Use 3–24 letters, numbers or underscores.") : z.string(),
    email: mode !== "reset-password" ? z.string().trim().email("Enter a valid email address.") : z.string(),
    password: mode === "forgot-password" ? z.string() : mode === "login"
      ? z.string().min(1, "Enter your password.").max(128)
      : z.string().min(8, "Use at least 8 characters.").max(128),
    confirmPassword: z.string(),
    birthDate: z.string(),
  }).refine(input => mode !== "reset-password" || input.password === input.confirmPassword, {
    path: ["confirmPassword"], message: "The passwords must match.",
  });
}

type AuthFields = z.infer<ReturnType<typeof formSchema>>;

export function AuthScreen({ mode }: { mode: AuthMode }) {
  const navigate = useNavigate();
  const account = useAccount();
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  const copy = authPages[mode];
  const submittingText = {
    login: "Signing in…", register: "Creating your account…",
    "forgot-password": "Sending recovery link…", "reset-password": "Updating password…",
  }[mode];
  const { register, handleSubmit, formState: { errors, isSubmitting }, reset } = useForm<AuthFields>({
    resolver: zodResolver(formSchema(mode)),
    defaultValues: { name: "", username: "", email: "", password: "", confirmPassword: "", birthDate: "" },
  });
  const fields: { name: FieldPath<AuthFields>; label: string; type: string; autoComplete: string }[] = [];
  if (mode === "register") fields.push(
    { name: "name", label: "Display name", type: "text", autoComplete: "nickname" },
    { name: "username", label: "Username", type: "text", autoComplete: "username" },
  );
  if (mode !== "reset-password") fields.push({ name: "email", label: "Email address", type: "email", autoComplete: "email" });
  if (mode === "register") fields.push({
    name: "birthDate", label: "Date of birth (optional)", type: "date", autoComplete: "bday",
  });
  if (mode !== "forgot-password") fields.push({
    name: "password", label: "Password", type: "password",
    autoComplete: mode === "login" ? "current-password" : "new-password",
  });
  if (mode === "reset-password") fields.push({
    name: "confirmPassword", label: "Confirm password", type: "password", autoComplete: "new-password",
  });

  const submit = handleSubmit(async data => {
    setError("");
    setFeedback("");
    try {
      switch (mode) {
        case "login":
          account.setProfile(await accountApi.login(data.email, data.password));
          {
            let invite: string | null = null;
            try {
              invite = sessionStorage.getItem(pendingGroupInvite);
              sessionStorage.removeItem(pendingGroupInvite);
            } catch { /* Browser storage may be unavailable. */ }
            if (invite) await navigate({ to: "/groups", search: { invite } });
            else await navigate({ to: "/chats" });
          }
          break;
        case "register": {
          const result = await accountApi.register({
            name: data.name, username: data.username, email: data.email, password: data.password,
            date_of_birth: data.birthDate || null,
          });
          if (result.email_verification_required) {
            account.setVerification({ email: data.email, codeSent: result.code_sent });
            reset();
            await navigate({ to: "/verify-email" });
            return;
          }
          setFeedback("Account created. You can now sign in.");
          setComplete(true);
          break;
        }
        case "forgot-password":
          await accountApi.requestReset(data.email);
          setFeedback("If an account exists for that address, it will receive a recovery link.");
          break;
        case "reset-password": {
          const token = readActionToken();
          if (!token) {
            setError("Open the password reset link from your email.");
            return;
          }
          await accountApi.resetPassword(token, data.password);
          clearActionToken();
          account.setProfile(null);
          setFeedback("Password updated. Sign in with your new password.");
          setComplete(true);
          break;
        }
      }
      reset();
    } catch (failure) {
      setError(describeApiError(failure));
    }
  });

  return (
    <AuthLayout>
          {mode !== "login" && <Link to="/login" className="auth-back">
            <ArrowLeft size={15} /> Back to sign in
          </Link>}
          <h1>{copy.title}</h1>
          <p className="auth-summary">{copy.summary}</p>
          {!complete && <form onSubmit={submit} noValidate className="auth-form" aria-busy={isSubmitting}>
            {fields.map(({ name, label, type, autoComplete }) => (
              <div className="form-field" key={name}>
                <div className="field-heading">
                  <label htmlFor={name}>{label}</label>
                  {name === "password" && mode === "login" && <Link to="/forgot-password">Forgot password?</Link>}
                </div>
                <div className="field-control">
                  <input id={name} type={type === "password" && showPassword ? "text" : type}
                    autoComplete={autoComplete} maxLength={type === "password" ? 128 : 254}
                    aria-invalid={!!errors[name]} aria-describedby={errors[name] ? `${name}-error` : undefined}
                    className={name === "password" ? "password-field" : undefined} {...register(name)} />
                  {name === "password" && <Button variant="ghost" size="icon" className="password-toggle"
                    aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(value => !value)}>
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </Button>}
                </div>
                {errors[name] && <p id={`${name}-error`} className="field-error">{errors[name]?.message}</p>}
              </div>
            ))}
            {error && <p className="auth-message auth-message-error" role="alert">{error}</p>}
            <Button type="submit" disabled={isSubmitting || !account.ready}>
              {isSubmitting ? submittingText : !account.ready ? "Connecting…" : copy.action}
              {!isSubmitting && account.ready && <ArrowRight size={17} />}
            </Button>
          </form>}
          {feedback && <p className="auth-message" role="status">{feedback}</p>}
          {complete && <Button className="mt-4" asChild><Link to="/login">Go to sign in<ArrowRight size={17} /></Link></Button>}
          {mode === "login" && <p className="auth-alternative">New to CipherChat? <Link to="/register">Create an account</Link></p>}
          {mode === "login" && <p className="auth-alternative"><Link to="/verify-email">Verify your email</Link></p>}
          {mode === "register" && !complete && <p className="auth-alternative">Already have an account? <Link to="/login">Sign in</Link></p>}
    </AuthLayout>
  );
}
