"use client";

import { Barcode, ClipboardCheck, FileText, History, Home, LogOut, Menu, Package, Settings, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Message } from "@/components/ui";
import { useSession } from "@/lib/session";
import { INVENTORY_PERMISSIONS } from "@/lib/types";

/**
 * Cadre du site : menu à gauche sur ordinateur, bouton « Menu » en haut sur un petit écran.
 * Le site sert à regarder et gérer ; scanner, compter et les entrées / sorties se font sur la tablette.
 */
const MENU = [
  { href: "/", label: "Accueil", Icon: Home },
  { href: "/articles", label: "Articles", Icon: Package },
  { href: "/purchases", label: "Factures achat", Icon: FileText },
  { href: "/inventory", label: "Inventaires", Icon: ClipboardCheck },
  { href: "/history", label: "Historique", Icon: History },
  { href: "/labels", label: "Codes-barres", Icon: Barcode },
  { href: "/users", label: "Utilisateurs", Icon: Users },
  { href: "/settings", label: "Paramètres", Icon: Settings },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, can, signOut, notice, dismiss } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace("/login");
    else if (user.mustChangePin && pathname !== "/settings/pin") router.replace("/settings/pin");
  }, [user, loading, pathname, router]);
  useEffect(() => setOpen(false), [pathname]);

  if (loading || !user) return <div className="splash">Gestion Inventaire</div>;

  const toast = notice && (
    <div className={`toast ${notice.isError ? "toast-error" : ""}`} role={notice.isError ? "alert" : "status"} key={notice.id}>
      <span className="grow">{notice.text}</span>
      <button type="button" onClick={dismiss} aria-label="Fermer le message"><X size={20} aria-hidden /></button>
    </div>
  );

  // Code PIN provisoire : rien d'autre à faire avant d'avoir choisi le sien.
  if (user.mustChangePin) return <main className="solo">{pathname === "/settings/pin" && children}{toast}</main>;

  const allowed = (path: string) => {
    if (path.startsWith("/inventory")) return INVENTORY_PERMISSIONS.some(can);
    if (path.startsWith("/purchases")) return can("PURCHASE_CREATE") || can("PURCHASE_CONFIRM");
    if (path.startsWith("/users") || path === "/settings/sync-key") return can("MANAGE_USERS");
    return true;
  };
  const items = MENU.filter(({ href }) => allowed(href));

  return (
    <div className="shell">
      <div className="side">
        <div className="side-top">
          <div className="side-name">Gestion Inventaire</div>
          <button type="button" className="side-toggle" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(!open)}>
            {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />} Menu
          </button>
        </div>
        <div id="menu" className={`side-body ${open ? "open" : ""}`}>
          <nav aria-label="Menu">
            {items.map(({ href, label, Icon }) => {
              const on = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link key={href} href={href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>
                  <Icon size={22} aria-hidden /> {label}
                </Link>
              );
            })}
          </nav>
          <div className="side-user">
            <div className="side-me">
              <span className="avatar" aria-hidden>{user.displayName.slice(0, 1).toUpperCase()}</span>
              <div className="grow">
                <strong>{user.displayName}</strong>
                <span className="role">{user.role.name}</span>
              </div>
            </div>
            <button type="button" className="side-out" onClick={signOut}><LogOut size={20} aria-hidden /> Se déconnecter</button>
          </div>
        </div>
      </div>
      <main className="main">
        {allowed(pathname) ? children : (
          <div className="page"><Message kind="info">Cette page n&apos;est pas pour votre compte. Demandez à l&apos;administrateur.</Message></div>
        )}
      </main>
      {toast}
    </div>
  );
}
