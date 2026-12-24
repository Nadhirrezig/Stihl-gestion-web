"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PinPad } from "@/components/PinPad";
import { Button, MessageBanner, SectionCard } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { CurrentUser, LoginEntry } from "@/lib/types";

/** Connexion : toucher son nom, taper son code PIN (comme sur la tablette). */
export default function LoginPage() {
  const router = useRouter();
  const { user, signIn } = useSession();
  const [users, setUsers] = useState<LoginEntry[] | null>(null);
  const [selected, setSelected] = useState<LoginEntry | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) router.replace(user.mustChangePin ? "/settings/pin" : "/");
  }, [user, router]);

  useEffect(() => {
    api<LoginEntry[]>("/auth/users")
      .then(setUsers)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Serveur injoignable."));
  }, []);

  const submit = async () => {
    if (!selected || pin.length < 4 || busy) return;
    setBusy(true);
    try {
      const res = await api<{ token: string; user: CurrentUser }>("/auth/login", { body: { userId: selected.id, pin } });
      signIn(res.token, res.user);
    } catch (e) {
      setPin("");
      if (e instanceof ApiError && e.code === "WRONG_PIN") {
        const left = (e.details as { remainingAttempts?: number })?.remainingAttempts;
        setError(`Code PIN incorrect.${left ? ` Encore ${left} essai(s) avant blocage.` : ""}`);
      } else if (e instanceof ApiError && e.code === "LOCKED") {
        setError("Trop de codes faux : compte bloqué 30 secondes.");
      } else {
        setError(e instanceof ApiError ? e.message : "Erreur inattendue.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-panel">
        <h1>Gestion Inventaire</h1>
        {!selected ? (
          <>
            <div style={{ textAlign: "center", fontSize: 18 }}>Touchez votre nom</div>
            {error && <MessageBanner kind="ERROR" text={error} />}
            {!users && !error && <div style={{ textAlign: "center" }}>Chargement…</div>}
            <div className="user-grid">
              {users?.map((u) => (
                <button key={u.id} className="card user-tile" onClick={() => { setSelected(u); setPin(""); setError(null); }}>
                  <span className="avatar">{u.displayName.slice(0, 1).toUpperCase()}</span>
                  <span style={{ fontSize: 18, fontWeight: 600, textAlign: "center" }}>{u.displayName}</span>
                  <span className="muted">{u.roleName}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <SectionCard title={selected.displayName} actions={<Button variant="text" onClick={() => { setSelected(null); setError(null); }}>Changer de compte</Button>}>
            <div className="muted">Rôle : {selected.roleName} · tapez votre code PIN</div>
            {error && <MessageBanner kind="ERROR" text={error} />}
            <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={busy} />
          </SectionCard>
        )}
      </div>
    </div>
  );
}
