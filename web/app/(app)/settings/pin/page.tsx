"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Message, PageHead, PinInput } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";

/** Changer son code PIN ; obligatoire quand le code reçu est provisoire. */
export default function ChangePinPage() {
  const router = useRouter();
  const { user, refresh, notify, signOut } = useSession();
  const [forced] = useState(!!user?.mustChangePin);
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (pin !== again) {
      setError("Les deux nouveaux codes ne sont pas pareils. Tapez-les encore.");
      setPin("");
      setAgain("");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/auth/change-pin", { body: { currentPin: forced ? null : current, newPin: pin } });
      notify("Votre code PIN est changé.");
      await refresh();
      router.replace(forced ? "/" : "/settings");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Erreur inattendue.");
      setBusy(false);
    }
  };

  return (
    <div className="page page-narrow">
      <PageHead title={forced ? "Choisissez votre code PIN" : "Changer mon code PIN"} back={forced ? undefined : { href: "/settings", label: "Paramètres" }} />
      {forced && <Message kind="info">Bonjour {user?.displayName}. Le code reçu ne sert qu&apos;une fois : choisissez le vôtre.</Message>}
      <form
        className="card card-pad"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {!forced && <Field label="Code PIN actuel"><PinInput value={current} onChange={setCurrent} autoComplete="current-password" autoFocus /></Field>}
        <Field label="Nouveau code PIN" help="4 à 6 chiffres."><PinInput value={pin} onChange={setPin} autoComplete="new-password" autoFocus={forced} /></Field>
        <Field label="Encore une fois le nouveau code"><PinInput value={again} onChange={setAgain} autoComplete="new-password" /></Field>
        {error && <Message kind="error">{error}</Message>}
        <div className="row">
          <Button type="submit" size="big" disabled={busy || pin.length < 4 || again.length < 4 || (!forced && current.length < 4)}>Enregistrer</Button>
          {forced && <Button variant="secondary" size="big" onClick={signOut}>Se déconnecter</Button>}
        </div>
      </form>
    </div>
  );
}
