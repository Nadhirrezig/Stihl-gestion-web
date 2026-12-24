"use client";

import { KeyRound, Pencil, Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, Field, LinkButton, Message, PageHead, PinInput, Tag, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Role, User } from "@/lib/types";

type Draft = { id?: number; displayName: string; roleId: string; isActive: boolean; pin: string };

/** Comptes des personnes et compte hors ligne des tablettes (administrateur). */
export default function UsersPage() {
  const { user: me, notify, notifyError } = useSession();
  const users = useApi<User[]>("/users");
  const roles = useApi<Role[]>("/roles");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pinFor, setPinFor] = useState<User | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);

  const people = users.data?.filter((u) => !u.isOfflineAccount);
  const offline = users.data?.find((u) => u.isOfflineAccount);
  const choices = roles.data?.filter((r) => !r.isOffline) ?? [];

  const run = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await work();
      notify(message);
      setDraft(null);
      setPinFor(null);
      setPin("");
      await users.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (!draft) return;
    const body = { displayName: draft.displayName, roleId: Number(draft.roleId) };
    void (draft.id
      ? run(() => api(`/users/${draft.id}`, { method: "PATCH", body: { ...body, isActive: draft.isActive } }), "Compte enregistré.")
      : run(() => api("/users", { body: { ...body, pin: draft.pin } }), "Compte créé."));
  };

  return (
    <div className="page">
      <PageHead title="Utilisateurs" text="Les mêmes comptes servent sur le site et sur la tablette.">
        <LinkButton variant="secondary" href="/users/roles" icon={<ShieldCheck size={20} aria-hidden />}>Rôles et droits</LinkButton>
        <Button
          icon={<Plus size={20} aria-hidden />}
          disabled={!roles.data}
          onClick={() => setDraft({ displayName: "", roleId: String(choices.find((r) => !r.isAdmin)?.id ?? choices[0]?.id ?? ""), isActive: true, pin: "" })}
        >
          Nouvelle personne
        </Button>
      </PageHead>
      {users.error || !people ? (
        <Waiting of={users} />
      ) : (
        <>
          <div className="card table-card">
            <table className="table" style={{ minWidth: 760 }}>
              <thead>
                <tr><th scope="col" style={{ width: "32%" }}>Nom</th><th scope="col">Rôle</th><th scope="col">État</th><th scope="col"><span className="sr-only">Changer</span></th></tr>
              </thead>
              <tbody>
                {people.map((u) => (
                  <tr key={u.id} className={u.isActive ? "" : "off"}>
                    <th scope="row" className="name">{u.displayName}{u.id === me?.id && " (vous)"}</th>
                    <td>{u.role.name}</td>
                    <td>{!u.isActive ? <Tag tone="grey">Bloqué</Tag> : u.hasPin ? <Tag tone="ok">Actif</Tag> : <Tag tone="low">Pas de code PIN</Tag>}</td>
                    <td className="act">
                      <Button variant="secondary" size="small" icon={<KeyRound size={18} aria-hidden />} onClick={() => { setPin(""); setPinFor(u); }} label={`Nouveau code PIN pour ${u.displayName}`}>Code PIN</Button>
                      <Button variant="secondary" size="small" icon={<Pencil size={18} aria-hidden />} onClick={() => setDraft({ id: u.id, displayName: u.displayName, roleId: String(u.role.id), isActive: u.isActive, pin: "" })} label={`Modifier ${u.displayName}`}>Modifier</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {offline && (
            <section className="card card-pad">
              <h2>Quand la tablette n&apos;a pas de connexion</h2>
              <p>
                Toutes les tablettes utilisent alors un seul compte partagé, avec son propre code PIN. Il sert à compter,
                faire des entrées et sorties, et créer des articles. Tout est envoyé au serveur dès que la connexion revient.
              </p>
              {!offline.isActive ? (
                <Message kind="warning">Ce compte est bloqué : les tablettes ne marchent pas sans connexion.</Message>
              ) : !offline.hasPin ? (
                <Message kind="warning">Ce compte n&apos;a pas de code PIN : les tablettes ne marchent pas sans connexion.</Message>
              ) : (
                <Message kind="success">Les tablettes peuvent travailler sans connexion.</Message>
              )}
              <div className="row">
                <Button variant="secondary" icon={<KeyRound size={20} aria-hidden />} onClick={() => { setPin(""); setPinFor(offline); }}>{offline.hasPin ? "Changer son code PIN" : "Choisir son code PIN"}</Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => api(`/users/${offline.id}`, { method: "PATCH", body: { displayName: offline.displayName, roleId: offline.role.id, isActive: !offline.isActive } }),
                      offline.isActive ? "Compte sans connexion bloqué." : "Compte sans connexion autorisé.",
                    )
                  }
                >
                  {offline.isActive ? "Bloquer ce compte" : "Autoriser ce compte"}
                </Button>
              </div>
              <p className="small">Les tablettes reçoivent le changement à leur prochaine connexion.</p>
            </section>
          )}
        </>
      )}

      {draft && (
        <Dialog
          title={draft.id ? "Modifier le compte" : "Nouvelle personne"}
          closeLabel="Retour"
          onClose={() => setDraft(null)}
          confirm={{ label: draft.id ? "Enregistrer" : "Créer le compte", onClick: save, disabled: busy || !draft.displayName.trim() || (!draft.id && draft.pin.length < 4) }}
        >
          <Field label="Nom"><input value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} maxLength={60} autoComplete="off" /></Field>
          <Field label="Rôle">
            <select value={draft.roleId} onChange={(e) => setDraft({ ...draft, roleId: e.target.value })}>
              {choices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          {draft.id ? (
            <label className="check"><input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />Cette personne peut se connecter</label>
          ) : (
            <Field label="Code PIN" help="4 à 6 chiffres. Donnez-le à la personne : elle pourra le changer.">
              <PinInput value={draft.pin} onChange={(v) => setDraft({ ...draft, pin: v })} autoComplete="new-password" />
            </Field>
          )}
        </Dialog>
      )}
      {pinFor && (
        <Dialog
          title={pinFor.isOfflineAccount ? "Code PIN sans connexion" : `Nouveau code PIN pour ${pinFor.displayName}`}
          closeLabel="Retour"
          onClose={() => setPinFor(null)}
          confirm={{ label: "Enregistrer", disabled: busy || pin.length < 4, onClick: () => run(() => api(`/users/${pinFor.id}/pin`, { body: { pin } }), "Nouveau code PIN enregistré.") }}
        >
          <Field label="Code PIN" help="4 à 6 chiffres. L'ancien code ne marche plus.">
            <PinInput value={pin} onChange={setPin} autoComplete="new-password" />
          </Field>
        </Dialog>
      )}
    </div>
  );
}
