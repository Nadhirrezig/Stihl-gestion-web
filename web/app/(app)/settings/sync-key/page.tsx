"use client";

import { Copy, KeyRound, RefreshCw, Tablet } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, InfoRow, Loading, MessageBanner, ScreenScaffold, SectionCard } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";

type SyncKeyStatus = {
  configured: boolean;
  keyId: string | null;
  createdAt: string | null;
  createdBy: string | null;
  devices: { deviceId: string; usesCurrentKey: boolean; firstSeenAt: string; lastSeenAt: string; lastUser: string | null }[];
};

/**
 * Clé de synchronisation des tablettes (« sync-key »), réservée à l'administrateur.
 * Elle chiffre tous les échanges tablette ↔ serveur. Affichée UNE seule fois, à la génération :
 * le serveur ne la montre plus jamais ensuite. Une nouvelle clé remplace l'ancienne immédiatement.
 */
export default function SyncKeyPage() {
  const { can, notify, notifyError } = useSession();
  const { data, reload } = useApi<SyncKeyStatus>("/sync-key");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ key: string; qr: string } | null>(null);

  // La clé affichée disparaît si l'on quitte la page : elle n'est gardée nulle part dans le navigateur.
  useEffect(() => () => setFresh(null), []);

  if (!can("MANAGE_USERS")) {
    return (
      <ScreenScaffold title="Clé de synchronisation" back="/settings">
        <MessageBanner kind="ERROR" text="Réservé à l'administrateur." />
      </ScreenScaffold>
    );
  }

  const generate = async () => {
    setBusy(true);
    try {
      const result = await api<{ key: string }>("/sync-key/regenerate", { method: "POST", body: {} });
      const qr = await QRCode.toDataURL(result.key, { errorCorrectionLevel: "M", margin: 2, width: 320 });
      setFresh({ key: result.key, qr });
      setConfirm(false);
      notify("Nouvelle clé générée : l'ancienne ne fonctionne plus.");
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh.key);
      notify("Clé copiée.");
    } catch {
      notify("Copie impossible : recopiez la clé à la main.");
    }
  };

  return (
    <ScreenScaffold title="Clé de synchronisation" back="/settings">
      <SectionCard title="sync-key des tablettes">
        <span>
          Les tablettes chiffrent tous leurs échanges avec le serveur (AES-256-GCM) grâce à cette clé. Sans la bonne clé,
          une tablette ne peut ni se connecter ni synchroniser.
        </span>
        {!data ? (
          <Loading />
        ) : data.configured ? (
          <>
            <InfoRow label="Empreinte" value={<span className="mono">{data.keyId}</span>} />
            <InfoRow label="Générée le" value={data.createdAt ? formatDateTime(data.createdAt) : "—"} />
            <InfoRow label="Par" value={data.createdBy ?? "—"} />
          </>
        ) : (
          <MessageBanner kind="WARNING" text="Aucune clé : les tablettes ne peuvent pas encore se connecter au serveur." />
        )}
        <Button icon={data?.configured ? <RefreshCw size={20} /> : <KeyRound size={20} />} onClick={() => (data?.configured ? setConfirm(true) : generate())} disabled={busy}>
          {data?.configured ? "Générer une nouvelle clé" : "Générer la clé"}
        </Button>
      </SectionCard>

      {fresh && (
        <SectionCard title="Nouvelle clé : à saisir sur chaque tablette">
          <MessageBanner kind="WARNING" text="Cette clé ne sera plus jamais affichée. Scannez-la maintenant sur chaque tablette (Paramètres > Serveur), ou notez-la en lieu sûr." />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fresh.qr} alt="QR code de la clé de synchronisation" width={240} height={240} />
            <div style={{ display: "grid", gap: 12 }}>
              <code className="mono" style={{ fontSize: 18, wordBreak: "break-all", maxWidth: 420 }}>{fresh.key}</code>
              <div className="grid-2">
                <Button variant="secondary" icon={<Copy size={20} />} onClick={copy}>Copier</Button>
                <Button variant="text" onClick={() => setFresh(null)}>Masquer</Button>
              </div>
            </div>
          </div>
        </SectionCard>
      )}

      <SectionCard title="Tablettes">
        {!data ? (
          <Loading />
        ) : data.devices.length === 0 ? (
          <span className="muted">Aucune tablette ne s&apos;est encore connectée.</span>
        ) : (
          data.devices.map((d) => (
            <div key={d.deviceId} className="info-row">
              <span>
                <Tablet size={16} /> <b className="mono">{d.deviceId}</b>
                {d.lastUser ? ` · ${d.lastUser}` : ""}
              </span>
              <span>
                {d.usesCurrentKey ? (
                  <span className="badge badge-normal">Clé actuelle</span>
                ) : (
                  <span className="badge badge-out">À reconfigurer</span>
                )}{" "}
                <span className="muted">vue le {formatDateTime(d.lastSeenAt)}</span>
              </span>
            </div>
          ))
        )}
      </SectionCard>

      <ConfirmDialog
        open={confirm}
        title="Remplacer la clé de synchronisation ?"
        confirmLabel="Générer une nouvelle clé"
        danger
        busy={busy}
        onConfirm={generate}
        onCancel={() => setConfirm(false)}
      >
        L&apos;ancienne clé cessera de fonctionner <b>immédiatement</b> : toutes les tablettes seront déconnectées du serveur
        jusqu&apos;à ce que vous leur donniez la nouvelle clé. Les données saisies hors ligne restent sur les tablettes et
        seront envoyées dès qu&apos;elles auront la nouvelle clé.
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
