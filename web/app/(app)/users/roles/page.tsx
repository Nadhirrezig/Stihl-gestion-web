"use client";

import { Pencil, Plus } from "lucide-react";
import { LinkButton, PageHead, Waiting } from "@/components/ui";
import { plural } from "@/lib/format";
import { useApi } from "@/lib/session";
import type { Role } from "@/lib/types";

/** Rôles : l'Administrateur a tous les droits ; les autres se règlent droit par droit. */
export default function RolesPage() {
  const roles = useApi<Role[]>("/roles");
  return (
    <div className="page">
      <PageHead title="Rôles et droits" text="Le rôle d'une personne dit ce qu'elle peut faire." back={{ href: "/users", label: "Utilisateurs" }}>
        <LinkButton href="/users/roles/edit" icon={<Plus size={20} aria-hidden />}>Nouveau rôle</LinkButton>
      </PageHead>
      {roles.error || !roles.data ? (
        <Waiting of={roles} />
      ) : (
        <div className="card table-card">
          <table className="table" style={{ minWidth: 640 }}>
            <thead>
              <tr><th scope="col">Rôle</th><th scope="col">Peut faire</th><th scope="col">Personnes</th><th scope="col"><span className="sr-only">Changer</span></th></tr>
            </thead>
            <tbody>
              {roles.data.map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="name">{r.name}</th>
                  <td>{r.isAdmin ? "Tout" : r.isOffline ? "Compte des tablettes sans connexion : compter, entrées et sorties, créer des articles" : plural(r.permissions.length, "droit", "droits")}</td>
                  <td>{r.userCount ?? 0}</td>
                  <td className="act">
                    {r.isAdmin || r.isOffline ? (
                      <span className="small">Ne change pas</span>
                    ) : (
                      <LinkButton variant="secondary" size="small" href={`/users/roles/edit?roleId=${r.id}`} icon={<Pencil size={18} aria-hidden />} label={`Modifier ${r.name}`}>Modifier</LinkButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
