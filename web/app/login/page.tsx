"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Message, PinInput } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { CurrentUser, LoginEntry } from "@/lib/types";

/** Dernière personne connectée sur cet ordinateur : son nom est déjà choisi la fois suivante. */
const LAST_USER = "gi.lastUser";

/** Connexion : cliquer sur son nom, taper son code PIN au clavier. Mêmes comptes que sur la tablette. */
export default function LoginPage() {
  const router = useRouter();
  const { user, signIn } = useSession();
  const [users, setUsers] = useState<LoginEntry[] | null>(null);
  const [selected, setSelected] = useState<LoginEntry | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (user) router.replace(user.mustChangePin ? "/settings/pin" : "/");
  }, [user, router]);

  const load = () => {
    setError(null);
    api<LoginEntry[]>("/auth/users")
      .then((list) => {
        setUsers(list);
        const last = window.localStorage.getItem(LAST_USER);
        setSelected((s) => s ?? list.find((u) => u.hasPin && String(u.id) === last) ?? null);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Serveur injoignable."));
  };
  useEffect(load, []);

  // Dès qu'un nom est choisi, on peut taper le code sans cliquer dans la case.
  useEffect(() => {
    if (selected && !busy) form.current?.querySelector("input")?.focus();
  }, [selected, busy]);

  const submit = async () => {
    if (!selected || pin.length < 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ token: string; user: CurrentUser }>("/auth/login", { body: { userId: selected.id, pin } });
      window.localStorage.setItem(LAST_USER, String(selected.id));
      signIn(res.token, res.user);
    } catch (e) {
      setPin("");
      if (e instanceof ApiError && e.code === "WRONG_PIN") {
        const left = (e.details as { remainingAttempts?: number } | undefined)?.remainingAttempts;
        setError(`Ce n'est pas le bon code.${left ? ` Il reste ${left} ${left > 1 ? "essais" : "essai"}.` : ""}`);
      } else if (e instanceof ApiError && e.code === "LOCKED") {
        setError("Trop de mauvais codes. Attendez 30 secondes, puis réessayez.");
      } else {
        setError(e instanceof ApiError ? e.message : "Erreur inattendue.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <h1>Gestion Inventaire</h1>
      <div className="card login-card">
        <div className="login-users">
          <h2>Cliquez sur votre nom</h2>
          {!users && !error && <p className="muted">Chargement…</p>}
          {!users && error && (
            <>
              <Message kind="error">{error}</Message>
              <Button variant="secondary" onClick={load}>Réessayer</Button>
            </>
          )}
          <div className="login-list">
            {users?.map((u) => (
              <button
                key={u.id}
                type="button"
                className="login-user"
                aria-pressed={selected?.id === u.id}
                disabled={!u.hasPin}
                onClick={() => {
                  setSelected({ ...u });
                  setPin("");
                  setError(null);
                }}
              >
                <span className="avatar" aria-hidden>{u.displayName.slice(0, 1).toUpperCase()}</span>
                <span className="grow">
                  <strong>{u.displayName}</strong>
                  <em>{u.hasPin ? u.roleName : "Pas encore de code : demandez à l'administrateur"}</em>
                </span>
              </button>
            ))}
          </div>
        </div>
        <form
          ref={form}
          className="login-pin"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div>
            <div className="login-hello">Bonjour{selected ? ` ${selected.displayName}` : ""}</div>
            <label htmlFor="pin">{selected ? "Tapez votre code PIN" : "Cliquez d'abord sur votre nom"}</label>
          </div>
          {selected ? <PinInput id="pin" value={pin} onChange={setPin} autoComplete="off" /> : <input id="pin" disabled />}
          {users && error && <Message kind="error">{error}</Message>}
          <Button type="submit" disabled={!selected || pin.length < 4 || busy}>{busy ? "Connexion…" : "Se connecter"}</Button>
          <p className="login-help">C&apos;est le même code que sur la tablette.</p>
        </form>
      </div>
    </main>
  );
}
