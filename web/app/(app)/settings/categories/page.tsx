"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Loading, ScreenScaffold, SectionCard, Switch, TextField } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Category } from "@/lib/types";

/** Catégories : création, renommage, désactivation ; jamais de suppression (CategoriesScreen.kt). */
export default function CategoriesPage() {
  const { notify, notifyError } = useSession();
  const { data, reload } = useApi<Category[]>("/categories");
  const [editing, setEditing] = useState<{ id?: number; name: string } | null>(null);

  const save = async () => {
    if (!editing) return;
    try {
      if (editing.id) await api(`/categories/${editing.id}`, { method: "PATCH", body: { name: editing.name } });
      else await api("/categories", { body: { name: editing.name } });
      notify(editing.id ? "Catégorie renommée." : "Catégorie créée.");
      setEditing(null);
      await reload();
    } catch (e) {
      notifyError(e);
    }
  };

  const toggle = async (c: Category, active: boolean) => {
    try {
      await api(`/categories/${c.id}`, { method: "PATCH", body: { isActive: active } });
      await reload();
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <ScreenScaffold title="Catégories" back="/settings" actions={<Button icon={<Plus size={20} />} onClick={() => setEditing({ name: "" })}>Nouvelle</Button>}>
      {!data ? (
        <Loading />
      ) : (
        <SectionCard>
          {data.length === 0 && <span className="muted">Aucune catégorie.</span>}
          <div className="list">
            {data.map((c) => (
              <div key={c.id} className="list-item">
                <button className="grow btn-text" style={{ textAlign: "left", border: 0, background: "none" }} onClick={() => setEditing({ id: c.id, name: c.name })}>
                  <div className="list-title">{c.name}</div>
                  <div className="list-sub">{c.articleCount} article(s) actif(s){c.isActive ? "" : " · désactivée"}</div>
                </button>
                <Switch label="Active" checked={c.isActive} onChange={(v) => toggle(c, v)} />
              </div>
            ))}
          </div>
        </SectionCard>
      )}
      <ConfirmDialog open={!!editing} title={editing?.id ? "Renommer la catégorie" : "Nouvelle catégorie"} confirmLabel="Enregistrer" onConfirm={save} onCancel={() => setEditing(null)}>
        <TextField label="Nom" value={editing?.name ?? ""} onChange={(v) => setEditing((e) => (e ? { ...e, name: v } : e))} autoFocus />
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
