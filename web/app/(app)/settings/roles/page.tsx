"use client";

import { Lock, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Loading, ScreenScaffold, SectionCard } from "@/components/ui";
import { useApi } from "@/lib/session";
import type { Role } from "@/lib/types";

/** Rôles : Administrateur verrouillé, les autres réglables droit par droit (RolesScreen.kt). */
export default function RolesPage() {
  const router = useRouter();
  const { data } = useApi<Role[]>("/roles");
  return (
    <ScreenScaffold title="Rôles" back="/settings" actions={<Button icon={<Plus size={20} />} onClick={() => router.push("/settings/roles/edit")}>Nouveau rôle</Button>}>
      {!data ? (
        <Loading />
      ) : (
        <SectionCard>
          <div className="list">
            {data.map((r) => (
              <Link key={r.id} href={r.isAdmin || r.isOffline ? "#" : `/settings/roles/edit?roleId=${r.id}`} className="list-item">
                <span className="grow">
                  <div className="list-title">{r.name}</div>
                  <div className="list-sub">
                    {r.isAdmin
                      ? "Tous les droits (non modifiable)"
                      : r.isOffline
                        ? "Compte hors ligne des tablettes : compter, entrées / sorties, créer des articles (non modifiable)"
                        : `${r.permissions.length} droit(s)`} · {r.userCount ?? 0} utilisateur(s)
                  </div>
                </span>
                {(r.isAdmin || r.isOffline) && <Lock size={18} />}
              </Link>
            ))}
          </div>
        </SectionCard>
      )}
    </ScreenScaffold>
  );
}
