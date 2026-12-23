"use client";

import { ChevronRight, KeyRound, ListChecks, Tablet, Tags } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Dialog, Message, PageHead } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";

type Issue = { reference: string; message: string };

export default function SettingsPage() {
  const { can, notifyError } = useSession();
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async () => {
    setBusy(true);
    try {
      setIssues((await api<{ issues: Issue[] }>("/integrity")).issues);
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const text = (title: string, help: string) => (
    <span className="grow"><strong>{title}</strong><span className="small">{help}</span></span>
  );
  const link = (href: string, icon: ReactNode, title: string, help: string) => (
    <Link href={href} className="link-row">{icon}{text(title, help)}<ChevronRight size={22} aria-hidden /></Link>
  );

  return (
    <div className="page page-narrow">
      <PageHead title="Paramètres" />
      <div className="card links">
        {link("/settings/pin", <KeyRound size={26} aria-hidden />, "Changer mon code PIN", "Le code sert sur le site et sur la tablette.")}
        {can("MANAGE_CATEGORIES") && link("/settings/categories", <Tags size={26} aria-hidden />, "Catégories", "Les groupes pour ranger les articles.")}
        {can("MANAGE_USERS") && link("/settings/sync-key", <Tablet size={26} aria-hidden />, "Clé de synchronisation", "Pour connecter une tablette au serveur.")}
        <button type="button" className="link-row" onClick={check} disabled={busy}>
          <ListChecks size={26} aria-hidden />
          {text("Vérifier le stock", "Contrôle que le stock et l'historique disent la même chose.")}
          <ChevronRight size={22} aria-hidden />
        </button>
      </div>
      {issues && (
        <Dialog title="Vérifier le stock" closeLabel="Fermer" onClose={() => setIssues(null)}>
          {issues.length === 0 ? (
            <Message kind="success">Tout va bien : le stock est correct.</Message>
          ) : (
            <Message kind="error">{["Il y a un problème. Montrez ce message à l'administrateur.", ...issues.map((i) => `• ${i.reference} : ${i.message}`)].join("\n")}</Message>
          )}
        </Dialog>
      )}
    </div>
  );
}
