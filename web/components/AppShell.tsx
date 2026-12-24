"use client";

import { ArrowLeftRight, Barcode, ClipboardCheck, Home, Package, ScanLine, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useSession } from "@/lib/session";
import { INVENTORY_PERMISSIONS } from "@/lib/types";

/**
 * Navigation identique à l'application Android : barre latérale anthracite sur grand écran,
 * barre du bas sur téléphone. Onglets selon le rôle (Mouvements avec le droit Entrées/sorties,
 * Inventaire avec au moins un droit d'inventaire).
 */
const TABS = [
  { href: "/", label: "Accueil", Icon: Home, match: (p: string) => p === "/" || p.startsWith("/alerts") },
  { href: "/articles", label: "Articles", Icon: Package, match: (p: string) => p.startsWith("/article") },
  { href: "/scanner", label: "Scanner", Icon: ScanLine, match: (p: string) => p.startsWith("/scanner") },
  { href: "/movement", label: "Mouvements", Icon: ArrowLeftRight, match: (p: string) => p.startsWith("/movement") || p.startsWith("/history") },
  { href: "/inventory", label: "Inventaire", Icon: ClipboardCheck, match: (p: string) => p.startsWith("/inventory") },
  { href: "/labels", label: "Codes-barres", Icon: Barcode, match: (p: string) => p.startsWith("/labels") },
  { href: "/settings", label: "Paramètres", Icon: Settings, match: (p: string) => p.startsWith("/settings") },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, can, notice, dismiss } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace("/login");
    else if (user.mustChangePin && pathname !== "/settings/pin") router.replace("/settings/pin");
  }, [user, loading, pathname, router]);

  if (loading || !user) return <div className="splash">Gestion Inventaire</div>;

  const visible = TABS.filter((t) => {
    if (t.href === "/movement") return can("STOCK_MOVEMENT");
    if (t.href === "/inventory") return INVENTORY_PERMISSIONS.some(can);
    return true;
  });

  return (
    <div className="shell">
      {!user.mustChangePin && (
        <nav className="rail" aria-label="Navigation principale">
          {visible.map(({ href, label, Icon, match }) => (
            <Link key={href} href={href} className={`rail-item ${match(pathname) ? "active" : ""}`}>
              <span className="rail-icon">
                <Icon size={24} />
              </span>
              <span className="rail-label">{label}</span>
            </Link>
          ))}
        </nav>
      )}
      <div className="shell-main">{children}</div>
      {notice && (
        <div className={`snackbar ${notice.isError ? "snackbar-error" : ""}`} role="status" key={notice.id}>
          <span className="grow">{notice.text}</span>
          <button className="snackbar-close" onClick={dismiss} aria-label="Fermer">
            ×
          </button>
        </div>
      )}
    </div>
  );
}
