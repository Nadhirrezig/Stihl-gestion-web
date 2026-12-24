"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PinPad } from "@/components/PinPad";
import { MessageBanner, ScreenScaffold, SectionCard } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { CurrentUser } from "@/lib/types";

/** Changement de son code PIN ; obligatoire après un PIN provisoire (ChangePinScreen.kt). */
export default function ChangePinPage() {
  const router = useRouter();
  const { user, refresh, notify } = useSession();
  const forced = !!user?.mustChangePin;
  const steps = forced ? (["new", "confirm"] as const) : (["current", "new", "confirm"] as const);
  const [step, setStep] = useState(0);
  const [values, setValues] = useState({ current: "", new: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = steps[step];
  const titles = { current: "Tapez votre code PIN actuel", new: "Choisissez un nouveau code PIN (4 à 6 chiffres)", confirm: "Confirmez le nouveau code PIN" };

  const next = async () => {
    if (step < steps.length - 1) {
      setStep(step + 1);
      setError(null);
      return;
    }
    if (values.new !== values.confirm) {
      setError("Les deux codes ne correspondent pas.");
      setValues({ ...values, new: "", confirm: "" });
      setStep(steps.indexOf("new"));
      return;
    }
    setBusy(true);
    try {
      await api<CurrentUser>("/auth/change-pin", { body: { currentPin: forced ? null : values.current, newPin: values.new } });
      await refresh();
      notify("Code PIN modifié.");
      router.replace("/");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Erreur inattendue.");
      setValues({ current: "", new: "", confirm: "" });
      setStep(0);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenScaffold title="Changer mon code PIN" back={forced ? undefined : "/settings"}>
      {forced && <MessageBanner kind="WARNING" text="Code PIN provisoire : choisissez votre propre code PIN avant de continuer." />}
      <SectionCard title={titles[key]}>
        {error && <MessageBanner kind="ERROR" text={error} />}
        <PinPad key={key} value={values[key]} onChange={(v) => setValues({ ...values, [key]: v })} onSubmit={next} disabled={busy} />
      </SectionCard>
    </ScreenScaffold>
  );
}
