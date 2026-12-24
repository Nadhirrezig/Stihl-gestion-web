import type { NextRequest } from "next/server";

/**
 * Relais vers le service API (conteneur « api ») : le navigateur ne parle qu'au site web,
 * l'adresse interne de l'API est lue à l'exécution (API_URL), pas figée au build.
 */
export const dynamic = "force-dynamic";

const API_URL = () => process.env.API_URL ?? "http://localhost:4000";

async function forward(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const target = `${API_URL()}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "accept"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  const hasBody = !["GET", "HEAD"].includes(req.method);
  try {
    const res = await fetch(target, { method: req.method, headers, body: hasBody ? await req.text() : undefined, cache: "no-store" });
    return new Response(res.body, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
  } catch {
    return Response.json({ error: { code: "API_UNREACHABLE", message: "Serveur injoignable. Vérifiez la connexion." } }, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
