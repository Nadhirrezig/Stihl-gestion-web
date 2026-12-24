"use client";

import { Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, Dialog, Field, PageHead, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Permission, Role } from "@/lib/types";

type Meta = {
  groups: { key: string; label: string }[];
  permissions: { key: Permission; switchLabel: string; group: string; configurable: boolean }[];
};

/** Mots du site quand le libellé du serveur est technique. */
const WORDS: Partial<Record<Permission, string>> = {
  REVERSE_MOVEMENT: "Annuler une entrée ou une sortie enregistrée par erreur",
};

/** Un rôle : son nom et une case par droit. */
function RoleEditor() {
  const router = useRouter();
  const roleId = useSearchParams().get("roleId");
  const { notify, notifyError } = useSession();
  const meta = useApi<Meta>("/meta");
  const roles = useApi<Role[]>("/roles");
  const role = roles.data?.find((r) => String(r.id) === roleId);
  const [name, setName] = useState("");
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!role) return;
    setName(role.name);
    setPermissions(role.permissions);
  }, [role]);

  const run = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await work();
      notify(message);
      router.push("/users/roles");
    } catch (e) {
      notifyError(e);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  };
  const body = { name, permissions };
  const save = () => run(() => (roleId ? api(`/roles/${roleId}`, { method: "PATCH", body }) : api("/roles", { body })), "Rôle enregistré.");

  return (
    <div className="page page-narrow">
      <PageHead title={roleId ? "Modifier le rôle" : "Nouveau rôle"} back={{ href: "/users/roles", label: "Rôles et droits" }}>
        {role && <Button variant="danger" icon={<Trash2 size={20} aria-hidden />} onClick={() => setAsking(true)}>Supprimer</Button>}
      </PageHead>
      {meta.error || !meta.data ? (
        <Waiting of={meta} />
      ) : roles.error || !roles.data ? (
        <Waiting of={roles} />
      ) : (
        <>
          <section className="card card-pad">
            <Field label="Nom du rôle"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></Field>
          </section>
          {meta.data.groups.map((g) => {
            const items = meta.data!.permissions.filter((p) => p.group === g.key && p.configurable);
            return items.length === 0 ? null : (
              <section key={g.key} className="card card-pad">
                <fieldset>
                  <legend>{g.label}</legend>
                  {items.map((p) => (
                    <label key={p.key} className="check">
                      <input
                        type="checkbox"
                        checked={permissions.includes(p.key)}
                        onChange={(e) => setPermissions((l) => (e.target.checked ? [...l, p.key] : l.filter((x) => x !== p.key)))}
                      />
                      {WORDS[p.key] ?? p.switchLabel}
                    </label>
                  ))}
                </fieldset>
              </section>
            );
          })}
          <p className="muted">Seul l&apos;Administrateur peut gérer les utilisateurs et les rôles.</p>
          <div className="row"><Button size="big" onClick={save} disabled={busy || !name.trim()}>Enregistrer</Button></div>
        </>
      )}
      {asking && (
        <Dialog title="Supprimer ce rôle ?" onClose={() => setAsking(false)} confirm={{ label: "Oui, supprimer", danger: true, disabled: busy, onClick: () => run(() => api(`/roles/${roleId}`, { method: "DELETE" }), "Rôle supprimé.") }}>
          <p>C&apos;est possible seulement si personne n&apos;a ce rôle.</p>
        </Dialog>
      )}
    </div>
  );
}

export default function RoleEditPage() {
  return <Suspense><RoleEditor /></Suspense>;
}
