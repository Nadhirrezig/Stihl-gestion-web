"use client";

import { KeyRound, LogOut, ShieldCheck, Tablet, Tags, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, MessageBanner, ScreenScaffold, SectionCard } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";

/** Paramètres (SettingsScreen.kt). Les réglages propres à la tablette (son, vibration, plein écran) restent sur la tablette. */
export default function SettingsPage() {
  const router = useRouter();
  const { user, can, signOut, notifyError } = useSession();
  const [issues, setIssues] = useState<{ reference: string; message: string }[] | null>(null);

  const check = async () => {
    try {
      setIssues((await api<{ issues: { reference: string; message: string }[] }>("/integrity")).issues);
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <ScreenScaffold title="Paramètres">
      <SectionCard title="Mon compte">
        <b style={{ fontSize: 18 }}>Connecté : {user?.displayName}</b>
        <div>Rôle : {user?.role.name}</div>
        <div className="grid-2">
          <Button variant="secondary" icon={<KeyRound size={20} />} onClick={() => router.push("/settings/pin")}>Changer mon code PIN</Button>
          <Button variant="secondary" icon={<LogOut size={20} />} onClick={signOut}>Se déconnecter</Button>
        </div>
      </SectionCard>
      {(can("MANAGE_USERS") || can("MANAGE_CATEGORIES")) && (
        <SectionCard title="Gestion">
          {can("MANAGE_USERS") && <span className="muted">Comptes, codes PIN et rôles : réservé à l&apos;administrateur.</span>}
          <div className="grid-2">
            {can("MANAGE_USERS") && <Button icon={<Users size={20} />} onClick={() => router.push("/settings/users")}>Utilisateurs</Button>}
            {can("MANAGE_USERS") && <Button icon={<ShieldCheck size={20} />} onClick={() => router.push("/settings/roles")}>Rôles</Button>}
            {can("MANAGE_CATEGORIES") && <Button variant="secondary" icon={<Tags size={20} />} onClick={() => router.push("/settings/categories")}>Catégories</Button>}
            {can("MANAGE_USERS") && (
              <Button variant="secondary" icon={<Tablet size={20} />} onClick={() => router.push("/settings/sync-key")}>Clé de synchronisation (tablettes)</Button>
            )}
          </div>
        </SectionCard>
      )}
      <SectionCard title="Contrôle d'intégrité">
        <span>Compare le stock de chaque article au total de ses mouvements et aux n° de série en stock.</span>
        <Button variant="secondary" onClick={check}>Lancer le contrôle</Button>
        {issues && issues.length === 0 && <MessageBanner kind="SUCCESS" text="Aucune anomalie : le stock est cohérent avec le registre." />}
        {issues && issues.length > 0 && (
          <MessageBanner kind="ERROR" text={issues.map((i) => `• ${i.reference} : ${i.message}`).join("\n")} />
        )}
      </SectionCard>
      <SectionCard title="À propos">
        <div>Gestion Inventaire · serveur central (web et tablettes)</div>
      </SectionCard>
    </ScreenScaffold>
  );
}
