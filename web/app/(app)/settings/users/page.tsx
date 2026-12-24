"use client";

import { KeyRound, Plus, WifiOff } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Loading, MessageBanner, ScreenScaffold, SectionCard, Select, Switch, TextField } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Role, User } from "@/lib/types";

type Draft = { id?: number; displayName: string; roleId: string; isActive: boolean; pin: string; offline?: boolean };

/** Comptes (administrateur) : création, rôle, désactivation, nouveau code PIN (UsersScreen.kt). */
export default function UsersPage() {
  const { notify, notifyError } = useSession();
  const users = useApi<User[]>("/users");
  const roles = useApi<Role[]>("/roles");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pinFor, setPinFor] = useState<User | null>(null);
  const [pin, setPin] = useState("");

  const save = async () => {
    if (!draft) return;
    try {
      if (draft.id) {
        await api(`/users/${draft.id}`, { method: "PATCH", body: { displayName: draft.displayName, roleId: Number(draft.roleId), isActive: draft.isActive } });
        notify("Compte modifié.");
      } else {
        await api("/users", { body: { displayName: draft.displayName, roleId: Number(draft.roleId), pin: draft.pin } });
        notify("Compte créé.");
      }
      setDraft(null);
      await users.reload();
    } catch (e) {
      notifyError(e);
    }
  };

  const savePin = async () => {
    if (!pinFor) return;
    try {
      await api(`/users/${pinFor.id}/pin`, { body: { pin } });
      notify(`Nouveau code PIN défini pour ${pinFor.displayName}.`);
      setPinFor(null);
      setPin("");
      await users.reload();
    } catch (e) {
      notifyError(e);
    }
  };

  const defaultRole = roles.data?.find((r) => !r.isAdmin && !r.isOffline)?.id ?? roles.data?.[0]?.id;
  const offline = users.data?.find((u) => u.isOfflineAccount);
  const people = users.data?.filter((u) => !u.isOfflineAccount);

  return (
    <ScreenScaffold
      title="Utilisateurs"
      back="/settings"
      actions={<Button icon={<Plus size={20} />} onClick={() => setDraft({ displayName: "", roleId: String(defaultRole ?? ""), isActive: true, pin: "" })}>Nouveau</Button>}
    >
      {offline && (
        <SectionCard title="Compte hors ligne (tablettes)">
          <span>
            Compte partagé par toutes les tablettes, utilisable <b>seulement sans connexion</b> : compter un inventaire en cours,
            entrées / sorties / retours, créer des articles. Tout est envoyé au serveur au retour de la connexion.
          </span>
          {!offline.hasPin && <MessageBanner kind="WARNING" text="Aucun code PIN : le mode hors ligne est indisponible sur les tablettes." />}
          {!offline.isActive && <MessageBanner kind="WARNING" text="Compte désactivé : le mode hors ligne est indisponible sur les tablettes." />}
          <div className="row">
            <Button variant="secondary" icon={<KeyRound size={18} />} onClick={() => setPinFor(offline)}>
              {offline.hasPin ? "Changer le code PIN hors ligne" : "Définir le code PIN hors ligne"}
            </Button>
            <Switch
              label="Mode hors ligne autorisé"
              checked={offline.isActive}
              onChange={async (v) => {
                try {
                  await api(`/users/${offline.id}`, { method: "PATCH", body: { displayName: offline.displayName, roleId: offline.role.id, isActive: v } });
                  await users.reload();
                } catch (e) {
                  notifyError(e);
                }
              }}
            />
          </div>
          <span className="muted row"><WifiOff size={16} /> Les tablettes reçoivent ce code PIN à leur prochaine synchronisation.</span>
        </SectionCard>
      )}
      {!people ? (
        <Loading />
      ) : (
        <SectionCard>
          <div className="list">
            {people.map((u) => (
              <div key={u.id} className="list-item">
                <button className="grow" style={{ textAlign: "left", border: 0, background: "none" }} onClick={() => setDraft({ id: u.id, displayName: u.displayName, roleId: String(u.role.id), isActive: u.isActive, pin: "" })}>
                  <div className="list-title">{u.displayName}</div>
                  <div className="list-sub">{u.role.name}{u.isActive ? "" : " · désactivé"}{u.hasPin ? "" : " · aucun code PIN"}</div>
                </button>
                <Button variant="text" icon={<KeyRound size={18} />} onClick={() => setPinFor(u)}>Code PIN</Button>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
      <ConfirmDialog open={!!draft} title={draft?.id ? "Modifier le compte" : "Nouveau compte"} confirmLabel="Enregistrer" onConfirm={save} onCancel={() => setDraft(null)}>
        {draft && (
          <>
            <TextField label="Nom" value={draft.displayName} onChange={(v) => setDraft({ ...draft, displayName: v })} autoFocus />
            <Select label="Rôle" value={draft.roleId} onChange={(v) => setDraft({ ...draft, roleId: v })}>
              {roles.data?.filter((r) => !r.isOffline).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
            {draft.id ? (
              <Switch label="Compte actif" checked={draft.isActive} onChange={(v) => setDraft({ ...draft, isActive: v })} />
            ) : (
              <TextField label="Code PIN (4 à 6 chiffres)" value={draft.pin} onChange={(v) => setDraft({ ...draft, pin: v.replace(/\D/g, "").slice(0, 6) })} type="password" inputMode="numeric" />
            )}
          </>
        )}
      </ConfirmDialog>
      <ConfirmDialog open={!!pinFor} title={`Nouveau code PIN · ${pinFor?.displayName ?? ""}`} confirmLabel="Définir" onConfirm={savePin} onCancel={() => setPinFor(null)}>
        <span className="muted">Pour un code oublié : le compte est aussi débloqué.</span>
        <TextField label="Code PIN (4 à 6 chiffres)" value={pin} onChange={(v) => setPin(v.replace(/\D/g, "").slice(0, 6))} type="password" inputMode="numeric" autoFocus />
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
