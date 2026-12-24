"use client";

import { Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, ConfirmDialog, Loading, ScreenScaffold, SectionCard, Switch, TextField } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Permission, Role } from "@/lib/types";

type Meta = {
  groups: { key: string; label: string }[];
  permissions: { key: Permission; switchLabel: string; group: string; configurable: boolean }[];
};

/** Éditeur de rôle : un interrupteur par droit, regroupés par rubrique (RoleEditorScreen.kt). */
function RoleEditor() {
  const router = useRouter();
  const roleId = useSearchParams().get("roleId");
  const { notify, notifyError } = useSession();
  const meta = useApi<Meta>("/meta");
  const roles = useApi<Role[]>("/roles");
  const role = roles.data?.find((r) => String(r.id) === roleId);
  const [name, setName] = useState("");
  const [perms, setPerms] = useState<Permission[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (role) {
      setName(role.name);
      setPerms(role.permissions);
    }
  }, [role]);

  const save = async () => {
    try {
      if (roleId) await api(`/roles/${roleId}`, { method: "PATCH", body: { name, permissions: perms } });
      else await api("/roles", { body: { name, permissions: perms } });
      notify("Rôle enregistré.");
      router.replace("/settings/roles");
    } catch (e) {
      notifyError(e);
    }
  };

  const remove = async () => {
    try {
      await api(`/roles/${roleId}`, { method: "DELETE" });
      notify("Rôle supprimé.");
      router.replace("/settings/roles");
    } catch (e) {
      notifyError(e);
      setConfirmDelete(false);
    }
  };

  if (!meta.data || (roleId && !roles.data)) return <Loading />;
  return (
    <ScreenScaffold
      title={roleId ? "Modifier le rôle" : "Nouveau rôle"}
      back="/settings/roles"
      actions={roleId ? <button className="icon-btn" aria-label="Supprimer le rôle" onClick={() => setConfirmDelete(true)}><Trash2 size={22} /></button> : undefined}
    >
      <SectionCard>
        <TextField label="Nom du rôle" value={name} onChange={setName} autoFocus />
      </SectionCard>
      {meta.data.groups
        .filter((g) => meta.data!.permissions.some((p) => p.group === g.key && p.configurable))
        .map((g) => (
          <SectionCard key={g.key} title={g.label}>
            {meta.data!.permissions
              .filter((p) => p.group === g.key && p.configurable)
              .map((p) => (
                <Switch
                  key={p.key}
                  label={p.switchLabel}
                  checked={perms.includes(p.key)}
                  onChange={(on) => setPerms((l) => (on ? [...l, p.key] : l.filter((x) => x !== p.key)))}
                />
              ))}
          </SectionCard>
        ))}
      <SectionCard><span className="muted">La gestion des utilisateurs et des rôles reste réservée au rôle Administrateur.</span></SectionCard>
      <Button onClick={save} disabled={!name.trim()} className="btn-block">Enregistrer</Button>
      <ConfirmDialog open={confirmDelete} title="Supprimer ce rôle ?" confirmLabel="Supprimer" danger onConfirm={remove} onCancel={() => setConfirmDelete(false)}>
        Possible seulement si aucun utilisateur n&apos;a ce rôle.
      </ConfirmDialog>
    </ScreenScaffold>
  );
}

export default function RoleEditPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RoleEditor />
    </Suspense>
  );
}
