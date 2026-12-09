import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { accountApi, isSignedOut, type AccountProfile } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";

interface AccountContextValue {
  profile: AccountProfile | null;
  ready: boolean;
  error: string;
  setProfile: (profile: AccountProfile | null) => void;
  restore: () => void;
  verification: { email: string; codeSent: boolean } | null;
  setVerification: (value: { email: string; codeSent: boolean } | null) => void;
}

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [verification, setVerification] = useState<AccountContextValue["verification"]>(null);

  useEffect(() => {
    let cancelled = false;
    void accountApi.restore().then(
      user => { if (!cancelled) setProfile(user); },
      failure => { if (!cancelled && !isSignedOut(failure)) setError(describeApiError(failure)); },
    ).finally(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, [attempt]);

  function restore() {
    setReady(false);
    setError("");
    setAttempt(previous => previous + 1);
  }

  const updateAccount = useCallback((value: AccountProfile | null) => {
    setError("");
    setProfile(value);
  }, []);

  return <AccountContext.Provider value={{ profile, ready, error, restore, verification, setVerification, setProfile: updateAccount }}>
    {children}
  </AccountContext.Provider>;
}

export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error("AccountProvider is missing");
  return account;
}
