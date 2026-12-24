"use client";

import { Archive, ArchiveRestore, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Dialog, Field, Message, PageHead, Waiting } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { plural } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article, Category } from "@/lib/types";

/** Même règle que le serveur : espaces et majuscules ne comptent pas dans un code. */
const normalize = (raw: string) => raw.replace(/[\u0000-\u001f\u007f-\u009f\s]/g, "").toUpperCase();

/**
 * Création ou modification d'un article.
 * Création : le stock de départ est un nombre, ou la liste des numéros de série si l'article est suivi ainsi.
 * Modification : nom, Ref°, catégorie, alerte, code-barres, archivage. La quantité ne change jamais ici.
 */
export function ArticleForm({ articleId }: { articleId?: number }) {
  const router = useRouter();
  const { can, notify, notifyError } = useSession();
  const editing = articleId != null;
  const existing = useApi<Article>(editing ? `/articles/${articleId}` : null);
  const categories = useApi<Category[]>("/categories?includeInactive=false");
  const [name, setName] = useState("");
  const [productRef, setProductRef] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [minimum, setMinimum] = useState("0");
  const [barcode, setBarcode] = useState("");
  const [trackSerials, setTrackSerials] = useState(false);
  const [quantity, setQuantity] = useState("0");
  const [serial, setSerial] = useState("");
  const [serials, setSerials] = useState<string[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [asking, setAsking] = useState<"archive" | "barcode" | "replace" | null>(null);
  // Création rejouable sans doublon (double clic, réseau coupé pendant l'envoi).
  const [clientUuid] = useState(newKey);

  const a = existing.data;
  const loadedId = a?.id;
  useEffect(() => {
    // Une seule fois : ajouter un code-barres relit la fiche sans effacer la saisie en cours.
    if (!a) return;
    setName(a.designation);
    setProductRef(a.productRef ?? "");
    setCategoryId(a.categoryId ? String(a.categoryId) : "");
    setMinimum(String(a.minimumQuantity));
    setTrackSerials(a.trackSerials);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedId]);

  const back = editing ? `/articles?article=${articleId}` : "/articles";
  const canEdit = can("MANAGE_ARTICLES");
  // Un stock de départ est une entrée sans facture achat : même droit.
  const canStart = can("DIRECT_STOCK_IN");
  const trackLocked = !!a && a.currentQuantity > 0;

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const addSerial = () => {
    const code = serial.trim();
    const n = normalize(code);
    if (!n) return;
    setSerial("");
    if (barcode && n === normalize(barcode)) return setWarning(`« ${code} » est le code-barres de l'article, pas un numéro de série.`);
    if (serials.some((s) => normalize(s) === n)) return setWarning(`« ${code} » est déjà dans la liste.`);
    setWarning(null);
    setSerials((list) => [...list, code]);
  };

  const save = () =>
    run(async () => {
      const min = Number(minimum || "0");
      const body = { designation: name, productRef: productRef.trim() || null, categoryId: categoryId ? Number(categoryId) : null, minimumQuantity: min, trackSerials };
      if (editing) {
        await api(`/articles/${articleId}`, { method: "PATCH", body });
        notify("Article enregistré.");
        router.push(back);
      } else {
        const created = await api<{ id: number; reference: string }>("/articles", {
          body: { ...body, barcode: barcode.trim() || null, ...(canStart && (trackSerials ? { serialNumbers: serials } : { quantity: Number(quantity || "0") })), clientUuid },
        });
        notify(`Article ${created.reference} créé.`);
        router.push(`/articles?article=${created.id}`);
      }
    });

  const addBarcode = () =>
    run(async () => {
      await api(`/articles/${articleId}/barcode`, { body: { value: barcode } });
      setBarcode("");
      notify("Code-barres ajouté.");
      await existing.reload();
    });

  const replaceBarcode = () =>
    run(async () => {
      await api(`/articles/${articleId}/barcode`, { method: "PUT", body: { value: barcode } });
      setAsking(null);
      setBarcode("");
      notify("Code-barres remplacé.");
      await existing.reload();
    });

  const removeBarcode = () =>
    run(async () => {
      setAsking(null);
      await api(`/barcodes/${a?.barcodeId}`, { method: "DELETE" });
      notify("Code-barres retiré.");
      await existing.reload();
    });

  const archive = (archived: boolean) =>
    run(async () => {
      setAsking(null);
      await api(`/articles/${articleId}/archive`, { body: { archived } });
      notify(archived ? "Article archivé." : "Article remis dans la liste.");
      await existing.reload();
    });

  const createCategory = () =>
    run(async () => {
      const { id } = await api<{ id: number }>("/categories", { body: { name: newCategory } });
      await categories.reload();
      setCategoryId(String(id));
      setNewCategory(null);
    });

  if (!canEdit && !(editing && can("ARCHIVE_ARTICLES"))) {
    return (
      <div className="page page-narrow">
        <PageHead title={editing ? "Modifier l'article" : "Nouvel article"} back={{ href: back, label: "Articles" }} />
        <Message kind="error">Votre compte ne permet pas de modifier les articles. Demandez à l&apos;administrateur.</Message>
      </div>
    );
  }

  return (
    <div className="page page-narrow">
      <PageHead title={editing ? "Modifier l'article" : "Nouvel article"} text={a?.reference} back={{ href: back, label: "Articles" }} />
      {editing && (existing.error || !a) ? (
        <Waiting of={existing} />
      ) : (
        <>
          {canEdit && (
            <section className="card card-pad">
              <Field label="Nom de l'article">
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus={!editing} />
              </Field>
              <Field label="Ref° (facultatif)" help="La référence du produit, par exemple 0000-007-3600.">
                <input value={productRef} onChange={(e) => setProductRef(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} />
              </Field>
              <div className="with-btn">
                <Field label="Catégorie">
                  <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                    <option value="">Sans catégorie</option>
                    {/* Une catégorie désactivée reste affichée sur l'article qui l'a déjà. */}
                    {a?.categoryId && !categories.data?.some((c) => c.id === a.categoryId) && <option value={a.categoryId}>{a.categoryName}</option>}
                    {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </Field>
                {can("MANAGE_CATEGORIES") && <Button variant="secondary" icon={<Plus size={20} aria-hidden />} onClick={() => setNewCategory("")}>Nouvelle catégorie</Button>}
              </div>
              <Field label="Alerte à partir de" help="Quand il reste ce nombre ou moins, l'article passe dans « Bientôt fini ».">
                <input value={minimum} onChange={(e) => setMinimum(e.target.value.replace(/\D/g, "").slice(0, 7))} inputMode="numeric" style={{ maxWidth: 160 }} />
              </Field>
              <div className="stack" style={{ gap: 6 }}>
                <label className="check">
                  <input type="checkbox" checked={trackSerials} disabled={trackLocked} onChange={(e) => setTrackSerials(e.target.checked)} />
                  N° de série
                </label>
                <span className="small">
                  {trackLocked
                    ? "On peut changer ce choix seulement quand le stock est à 0."
                    : "Cochez pour les machines : la tablette demande le numéro de chaque pièce. Sinon, on compte la quantité."}
                </span>
              </div>
              {editing && (
                <div className="row">
                  <Button onClick={save} disabled={busy || !name.trim()}>Enregistrer</Button>
                </div>
              )}
            </section>
          )}

          {!editing && (
            <>
              <section className="card card-pad">
                <h2>Code-barres</h2>
                <Field label="Code-barres de l'article (facultatif)" help="Le même code pour toutes les pièces de cet article. Vous pouvez aussi l'ajouter plus tard.">
                  <input value={barcode} onChange={(e) => setBarcode(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} />
                </Field>
              </section>
              {canStart && !trackSerials && (
                <section className="card card-pad">
                  <h2>Pièces déjà en stock</h2>
                  <Field label="Combien ?" help="Laissez 0 si vous n'en avez pas encore.">
                    <input value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, "").slice(0, 7))} inputMode="numeric" style={{ maxWidth: 160 }} />
                  </Field>
                </section>
              )}
              {canStart && trackSerials && <section className="card card-pad">
                <h2>Pièces déjà en stock</h2>
                <p>Chaque pièce a son numéro de série. Tapez un numéro, puis Ajouter. Vous pouvez aussi le faire plus tard avec la tablette.</p>
                <div className="with-btn">
                  <Field label="Numéro de série">
                    <input
                      value={serial}
                      onChange={(e) => setSerial(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") addSerial();
                      }}
                      maxLength={64}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </Field>
                  <Button variant="secondary" icon={<Plus size={20} aria-hidden />} onClick={addSerial} disabled={!serial.trim()}>Ajouter</Button>
                </div>
                {warning && <Message kind="warning">{warning}</Message>}
                {serials.length > 0 && (
                  <div className="serials">
                    {serials.map((s) => (
                      <span key={s} className="chip">
                        {s}
                        <button type="button" aria-label={`Retirer ${s}`} onClick={() => setSerials((l) => l.filter((x) => x !== s))}><X size={18} aria-hidden /></button>
                      </span>
                    ))}
                  </div>
                )}
                <p><b>Stock de départ : {plural(serials.length, "pièce", "pièces")}</b></p>
              </section>}
              <div className="row">
                <Button size="big" onClick={save} disabled={busy || !name.trim()}>Créer l&apos;article</Button>
              </div>
            </>
          )}

          {editing && a && canEdit && (
            <section className="card card-pad">
              <h2>Code-barres</h2>
              {a.barcode ? (
                <div className="row">
                  <span className="grow" style={{ fontSize: 20, fontWeight: 700 }}>{a.barcode}</span>
                  <Button variant="secondary" onClick={() => { setBarcode(""); setAsking("replace"); }} disabled={busy}>Remplacer</Button>
                  <Button variant="danger" icon={<Trash2 size={20} aria-hidden />} onClick={() => setAsking("barcode")} disabled={busy}>Retirer</Button>
                </div>
              ) : (
                <div className="with-btn">
                  <Field label="Cet article n'a pas de code-barres">
                    <input
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && barcode.trim() && !busy) void addBarcode();
                      }}
                      maxLength={64}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </Field>
                  <Button variant="secondary" onClick={addBarcode} disabled={busy || !barcode.trim()}>Ajouter</Button>
                </div>
              )}
            </section>
          )}

          {editing && a && can("ARCHIVE_ARTICLES") && (
            <section className="card card-pad">
              <h2>{a.isActive ? "Vous n'utilisez plus cet article ?" : "Cet article est archivé"}</h2>
              <p>
                {!a.isActive
                  ? "Il n'est plus dans la liste ni dans les inventaires."
                  : a.currentQuantity > 0
                    ? `Il reste ${plural(a.currentQuantity, "pièce", "pièces")} en stock. On peut archiver un article seulement quand son stock est à 0.`
                    : "Archivez-le : il quitte la liste, mais rien n'est effacé."}
              </p>
              <div className="row">
                {a.isActive ? (
                  <Button variant="secondary" icon={<Archive size={20} aria-hidden />} onClick={() => setAsking("archive")} disabled={busy || a.currentQuantity > 0}>Archiver</Button>
                ) : (
                  <Button variant="secondary" icon={<ArchiveRestore size={20} aria-hidden />} onClick={() => archive(false)} disabled={busy}>Remettre dans la liste</Button>
                )}
              </div>
            </section>
          )}
        </>
      )}

      {newCategory != null && (
        <Dialog title="Nouvelle catégorie" closeLabel="Retour" onClose={() => setNewCategory(null)} confirm={{ label: "Créer", onClick: createCategory, disabled: busy || !newCategory.trim() }}>
          <Field label="Nom"><input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} maxLength={60} /></Field>
        </Dialog>
      )}
      {asking === "archive" && (
        <Dialog title="Archiver cet article ?" onClose={() => setAsking(null)} confirm={{ label: "Oui, archiver", onClick: () => archive(true) }}>
          <p>Il quitte la liste et les inventaires. Rien n&apos;est effacé : vous pourrez le remettre.</p>
        </Dialog>
      )}
      {asking === "replace" && (
        <Dialog
          title="Remplacer le code-barres ?"
          onClose={() => { setAsking(null); setBarcode(""); }}
          confirm={{ label: "Oui, remplacer", onClick: replaceBarcode, disabled: busy || !barcode.trim() }}
        >
          <Field label="Nouveau code-barres" help="Scannez le code de la boîte, ou tapez-le.">
            <input
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              // Le lecteur envoie Entrée après le code : le remplacement attend quand même le bouton.
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <p>L&apos;ancien code <b>{a?.barcode}</b> ne sera plus reconnu : les étiquettes déjà imprimées avec lui ne marcheront plus.</p>
        </Dialog>
      )}
      {asking === "barcode" && (
        <Dialog title="Retirer ce code-barres ?" onClose={() => setAsking(null)} confirm={{ label: "Oui, retirer", onClick: removeBarcode, danger: true }}>
          <p>La tablette ne reconnaîtra plus le code <b>{a?.barcode}</b>.</p>
        </Dialog>
      )}
    </div>
  );
}
