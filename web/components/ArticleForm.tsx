"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, MessageBanner, ScanInput, ScreenScaffold, SectionCard, Select, TextField } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Article, Category } from "@/lib/types";

const normalize = (raw: string) => raw.replace(/[\u0000-\u001f\u007f-\u009f\s]/g, "").toUpperCase();

/**
 * Création / modification d'un article (ArticleFormScreen.kt).
 * Création : stock de départ = nombre de n° de série scannés (un mouvement « Stock initial » par unité).
 * Modification : informations descriptives uniquement, la quantité ne change jamais ici.
 */
export function ArticleForm({ articleId, initialBarcode }: { articleId?: number; initialBarcode?: string }) {
  const router = useRouter();
  const { can, notify, notifyError } = useSession();
  const editing = articleId != null;
  const existing = useApi<Article>(editing ? `/articles/${articleId}` : null);
  const categories = useApi<Category[]>("/categories?includeInactive=false");
  const [designation, setDesignation] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [minimum, setMinimum] = useState("0");
  const [barcode, setBarcode] = useState(initialBarcode ?? "");
  const [serials, setSerials] = useState<string[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCategory, setNewCategory] = useState<string | null>(null);
  // Création rejouable sans doublon (double clic, réseau coupé pendant l'envoi).
  const [clientUuid] = useState(newKey);

  useEffect(() => {
    const a = existing.data;
    if (!a) return;
    setDesignation(a.designation);
    setCategoryId(a.categoryId ? String(a.categoryId) : "");
    setMinimum(String(a.minimumQuantity));
  }, [existing.data]);

  const addSerial = (code: string) => {
    const n = normalize(code);
    if (!n) return;
    if (barcode && n === normalize(barcode)) {
      setWarning(`« ${code} » est le code-barres de l'article : ce n'est pas un n° de série.`);
      return;
    }
    if (serials.some((s) => normalize(s) === n)) {
      setWarning(`N° ${code} déjà scanné : non compté.`);
      return;
    }
    setWarning(null);
    setSerials((list) => [...list, code]);
  };

  const save = async () => {
    const min = Number(minimum);
    if (!Number.isInteger(min) || min < 0) {
      notify("Le stock minimum doit être un nombre entier positif ou nul.", true);
      return;
    }
    setBusy(true);
    try {
      const body = { designation, categoryId: categoryId ? Number(categoryId) : null, minimumQuantity: min };
      if (editing) {
        await api(`/articles/${articleId}`, { method: "PATCH", body });
        notify("Article modifié.");
        router.replace(`/articles/${articleId}`);
      } else {
        const created = await api<{ id: number; reference: string }>("/articles", {
          body: { ...body, barcode: barcode || null, serialNumbers: serials, clientUuid },
        });
        notify(`Article ${created.reference} créé.`);
        router.replace(`/articles/${created.id}`);
      }
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const createCategory = async () => {
    if (!newCategory?.trim()) return;
    try {
      const { id } = await api<{ id: number }>("/categories", { body: { name: newCategory } });
      await categories.reload();
      setCategoryId(String(id));
      setNewCategory(null);
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <ScreenScaffold title={editing ? "Modifier l'article" : "Nouvel article"} subtitle={existing.data?.reference} back>
      <SectionCard title="Informations">
        <TextField label="Désignation *" value={designation} onChange={setDesignation} autoFocus />
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="grow">
            <Select label="Catégorie (facultative)" value={categoryId} onChange={setCategoryId}>
              <option value="">Aucune</option>
              {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </div>
          {can("MANAGE_CATEGORIES") && <Button variant="text" icon={<Plus size={18} />} onClick={() => setNewCategory("")}>Nouvelle</Button>}
        </div>
        <TextField label="Stock minimum (seuil d'alerte)" value={minimum} onChange={setMinimum} inputMode="numeric" />
      </SectionCard>

      {!editing && (
        <>
          <SectionCard title="Stock de départ">
            <span>Le stock de départ est le nombre de n° de série scannés ci-dessous : <b>{serials.length}</b>.</span>
          </SectionCard>
          <SectionCard title="1. Code-barres de l'article">
            <TextField label="Code-barres (facultatif)" value={barcode} onChange={setBarcode} />
            <span className="muted">Un seul code-barres par article : il identifie l&apos;article, pas l&apos;unité.</span>
          </SectionCard>
          <SectionCard title="2. N° de série des unités en stock">
            <ScanInput label="Scanner le n° de série de chaque unité" onScan={addSerial} autoFocus={false} />
            {warning && <MessageBanner kind="WARNING" text={warning} />}
            <div className="row">
              {serials.map((s, i) => (
                <span key={s} className="chip chip-on row" style={{ gap: 6 }}>
                  <span className="mono">{s}</span>
                  <button className="icon-btn" style={{ width: 24, height: 24 }} aria-label={`Retirer ${s}`} onClick={() => setSerials((l) => l.filter((_, j) => j !== i))}>
                    <X size={16} />
                  </button>
                </span>
              ))}
            </div>
          </SectionCard>
        </>
      )}

      <Button onClick={save} disabled={busy || !designation.trim()} className="btn-block">
        {editing ? "Enregistrer" : `Créer l'article (${serials.length} en stock)`}
      </Button>

      <ConfirmDialog open={newCategory != null} title="Nouvelle catégorie" confirmLabel="Créer" onConfirm={createCategory} onCancel={() => setNewCategory(null)}>
        <TextField label="Nom" value={newCategory ?? ""} onChange={setNewCategory} autoFocus />
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
