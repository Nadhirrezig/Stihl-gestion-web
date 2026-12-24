import { LinkButton } from "@/components/ui";
import { plural } from "@/lib/format";
import type { Purchase } from "@/lib/types";

/** Ce qui attend l'administrateur (ici et sur l'accueil). */
export function PurchasesToCheck({ purchases }: { purchases: Purchase[] }) {
  const [first] = purchases;
  if (!first) return null;
  return (
    <section className="call">
      <div>
        <h2>{purchases.length === 1 ? "Une facture achat est comptée. Il faut la vérifier." : `${purchases.length} factures achat sont comptées. Il faut les vérifier.`}</h2>
        <p>
          {purchases.length === 1
            ? `${first.number} : ${plural(first.totalQuantity, "pièce", "pièces")}, comptée par ${first.submittedByName}.`
            : purchases.slice(0, 5).map((p) => p.number).join(", ") + (purchases.length > 5 ? "…" : "")}
        </p>
      </div>
      <LinkButton size="big" href={`/purchases/${(purchases.length === 1 ? first : purchases[purchases.length - 1]!).id}`}>Vérifier maintenant</LinkButton>
    </section>
  );
}
