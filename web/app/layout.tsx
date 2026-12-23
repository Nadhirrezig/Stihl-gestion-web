import type { Metadata, Viewport } from "next";
import "@fontsource-variable/roboto";
import { SessionProvider } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = { title: "Gestion Inventaire", description: "Gestion de stock et d'inventaire" };
export const viewport: Viewport = { themeColor: "#242424", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
