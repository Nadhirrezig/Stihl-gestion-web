"use client";

import { Copy, KeyRound, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { useState } from "react";
import { Button, Dialog, Message, PageHead, Tag, Waiting } from "@/components/ui";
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
 * Elle chiffre tous les échanges tablette ↔ serveur. Affichée UNE seule fois, à la création :
 * le serveur ne la montre plus jamais ensuite, et le navigateur ne la garde nulle part.
 * Une nouvelle clé remplace l'ancienne immédiatement.
 */
export default function SyncKeyPage() {
  const { notify, notifyError } = useSession();
  const status = useApi<SyncKeyStatus>("/sync-key", { live: true });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ key: string; qr: string } | null>(null);
  const data = status.data;

  const generate = async () => {
    setBusy(true);
    try {
      const result = await api<{ key: string }>("/sync-key/regenerate", { method: "POST", body: {} });
      const qr = await QRCode.toDataURL(result.key, { errorCorrectionLevel: "M", margin: 2, width: 320 });
      setFresh({ key: result.key, qr });
      setAsking(false);
      await status.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fresh!.key);
      notify("Clé copiée.");
    } catch {
      notify("La copie ne marche pas ici : écrivez la clé à la main.", true);
    }
  };

  return (
    <div className="page">
      <PageHead title="Clé de synchronisation" text="Chaque tablette a besoin de cette clé pour se connecter au serveur." back={{ href: "/settings", label: "Paramètres" }} />
      {status.error || !data ? (
        <Waiting of={status} />
      ) : (
        <>
          {fresh && (
            <section className="card card-pad">
              <h2>La nouvelle clé</h2>
              <Message kind="warning">Cette clé ne sera plus jamais affichée. Scannez-la maintenant avec chaque tablette (Paramètres, puis Serveur), ou écrivez-la dans un endroit sûr.</Message>
              <div className="row" style={{ gap: 28 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fresh.qr} alt="QR code de la clé" width={240} height={240} />
                <div className="stack grow" style={{ minWidth: 240 }}>
                  <code style={{ fontSize: 20, wordBreak: "break-all" }}>{fresh.key}</code>
                  <div className="row">
                    <Button variant="secondary" icon={<Copy size={20} aria-hidden />} onClick={copy}>Copier</Button>
                    <Button onClick={() => setFresh(null)}>C&apos;est fait, cacher la clé</Button>
                  </div>
                </div>
              </div>
            </section>
          )}
          <section className="card card-pad">
            <h2>La clé des tablettes</h2>
            {data.configured ? (
              <p>Clé créée le {formatDateTime(data.createdAt)} par {data.createdBy ?? "–"} (empreinte {data.keyId}).</p>
            ) : (
              <Message kind="warning">Il n&apos;y a pas encore de clé : les tablettes ne peuvent pas se connecter.</Message>
            )}
            <div className="row">
              <Button
                variant={data.configured ? "secondary" : "primary"}
                icon={data.configured ? <RefreshCw size={20} aria-hidden /> : <KeyRound size={20} aria-hidden />}
                onClick={() => (data.configured ? setAsking(true) : void generate())}
                disabled={busy}
              >
                {data.configured ? "Changer la clé" : "Créer la clé"}
              </Button>
            </div>
          </section>
          <div className="card table-card">
            <table className="table" style={{ minWidth: 680 }}>
              <thead>
                <tr><th scope="col">Tablette</th><th scope="col">Dernière personne</th><th scope="col">Dernière connexion</th><th scope="col">État</th></tr>
              </thead>
              <tbody>
                {data.devices.map((d) => (
                  <tr key={d.deviceId}>
                    <th scope="row" className="name">{d.deviceId}</th>
                    <td>{d.lastUser ?? "–"}</td>
                    <td>{formatDateTime(d.lastSeenAt)}</td>
                    <td>{d.usesCurrentKey ? <Tag tone="ok">Connectée</Tag> : <Tag tone="out">Doit recevoir la nouvelle clé</Tag>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.devices.length === 0 && <p className="empty">Aucune tablette ne s&apos;est encore connectée.</p>}
          </div>
        </>
      )}
      {asking && (
        <Dialog title="Changer la clé des tablettes ?" onClose={() => setAsking(false)} confirm={{ label: "Oui, changer la clé", danger: true, onClick: generate, disabled: busy }}>
          <p>L&apos;ancienne clé s&apos;arrête <b>tout de suite</b>. Il faudra donner la nouvelle clé à chaque tablette pour qu&apos;elle se reconnecte.</p>
          <p>Ce qui a été fait sans connexion reste sur les tablettes et sera envoyé ensuite.</p>
        </Dialog>
      )}
    </div>
  );
}
