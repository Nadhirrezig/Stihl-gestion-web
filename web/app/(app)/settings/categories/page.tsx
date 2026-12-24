"use client";

import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, Field, PageHead, Tag, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Category } from "@/lib/types";

/** Catégories : créer, renommer, cacher. Jamais de suppression. */
export default function CategoriesPage() {
  const { can, notify, notifyError } = useSession();
  const categories = useApi<Category[]>("/categories");
  const [draft, setDraft] = useState<{ id?: number; name: string; isActive: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = can("MANAGE_CATEGORIES");

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      if (draft.id) await api(`/categories/${draft.id}`, { method: "PATCH", body: { name: draft.name, isActive: draft.isActive } });
      else await api("/categories", { body: { name: draft.name } });
      notify(draft.id ? "Catégorie enregistrée." : "Catégorie créée.");
      setDraft(null);
      await categories.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHead title="Catégories" text="Les groupes pour ranger les articles." back={{ href: "/settings", label: "Paramètres" }}>
        {canEdit && <Button icon={<Plus size={20} aria-hidden />} onClick={() => setDraft({ name: "", isActive: true })}>Nouvelle catégorie</Button>}
      </PageHead>
      {categories.error || !categories.data ? (
        <Waiting of={categories} />
      ) : (
        <div className="card table-card">
          <table className="table" style={{ minWidth: 560 }}>
            <thead>
              <tr><th scope="col" style={{ width: "45%" }}>Nom</th><th scope="col">Articles</th><th scope="col">État</th><th scope="col"><span className="sr-only">Changer</span></th></tr>
            </thead>
            <tbody>
              {categories.data.map((c) => (
                <tr key={c.id} className={c.isActive ? "" : "off"}>
                  <th scope="row" className="name">{c.name}</th>
                  <td>{c.articleCount}</td>
                  <td>{c.isActive ? <Tag tone="ok">Utilisée</Tag> : <Tag tone="grey">Cachée</Tag>}</td>
                  <td className="act">
                    {canEdit && <Button variant="secondary" size="small" icon={<Pencil size={18} aria-hidden />} onClick={() => setDraft({ id: c.id, name: c.name, isActive: c.isActive })} label={`Modifier ${c.name}`}>Modifier</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {categories.data.length === 0 && <p className="empty">Il n&apos;y a pas encore de catégorie.</p>}
        </div>
      )}
      {draft && (
        <Dialog title={draft.id ? "Modifier la catégorie" : "Nouvelle catégorie"} closeLabel="Retour" onClose={() => setDraft(null)} confirm={{ label: "Enregistrer", onClick: save, disabled: busy || !draft.name.trim() }}>
          <Field label="Nom"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={60} /></Field>
          {draft.id && (
            <label className="check"><input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />On peut choisir cette catégorie pour un article</label>
          )}
        </Dialog>
      )}
    </div>
  );
}
