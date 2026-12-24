import JsBarcode from "jsbarcode";

/**
 * Planche A4 de 65 étiquettes (5 × 13) de 38 × 21,2 mm : mêmes mesures que l'application Quincaillerie.
 * Chaque étiquette porte la désignation sur une ligne, le code EAN-13 et ses chiffres. Mesures en millimètres.
 */
export const LABELS_PER_SHEET = 65;

const MODULE = 0.3; // la barre la plus fine
const QUIET_LEFT = 11 * MODULE;
const BARS_LEFT = (38 - (11 + 95 + 7) * MODULE) / 2 + QUIET_LEFT;
const BARS_TOP = 5.1;
const BAR_HEIGHT = 10.8;
const GUARD_HEIGHT = 12.2;
const DIGITS_Y = 18.8;
const isGuard = (i: number) => i < 3 || (i > 44 && i < 50) || i > 91;

/** Les 95 modules du code (« 1 » : noir), ou null si ce n'est pas un EAN-13 juste. */
export function ean13Modules(code: string): string | null {
  if (!/^\d{13}$/.test(code)) return null;
  const drawing: { encodings?: { data: string }[] } = {};
  try {
    JsBarcode(drawing, code, { format: "EAN13", flat: true });
  } catch {
    return null;
  }
  return drawing.encodings?.map((e) => e.data).join("") ?? null;
}

function barsPath(modules: string): string {
  let path = "";
  for (let i = 0; i < modules.length; ) {
    const start = i++;
    if (modules[start] !== "1") continue;
    while (modules[i] === "1" && isGuard(i) === isGuard(start)) i++;
    const width = ((i - start) * MODULE).toFixed(2);
    path += `M${(BARS_LEFT + start * MODULE).toFixed(2)} ${BARS_TOP}h${width}v${isGuard(start) ? GUARD_HEIGHT : BAR_HEIGHT}h-${width}z`;
  }
  return path;
}

function A4Label({ name, code }: { name: string; code: string }) {
  const digits = (text: string, left: number) =>
    [...text].map((d, i) => <text key={left + i} x={left + 7 * MODULE * (i + 0.5)} y={DIGITS_Y}>{d}</text>);
  return (
    <div className="a4-label">
      <div>{name}</div>
      <svg viewBox="0 0 38 21.2" fontSize={2.82} textAnchor="middle" aria-hidden>
        <path d={barsPath(ean13Modules(code) ?? "")} />
        {digits(code[0], BARS_LEFT - QUIET_LEFT)}
        {digits(code.slice(1, 7), BARS_LEFT + 3 * MODULE)}
        {digits(code.slice(7), BARS_LEFT + 50 * MODULE)}
      </svg>
    </div>
  );
}

export function A4Sheets({ labels }: { labels: { name: string; code: string }[] }) {
  const sheets = Array.from({ length: Math.ceil(labels.length / LABELS_PER_SHEET) }, (_, i) =>
    labels.slice(i * LABELS_PER_SHEET, (i + 1) * LABELS_PER_SHEET),
  );
  return sheets.map((sheet, i) => (
    <div key={i} className="a4">{sheet.map((l, j) => <A4Label key={j} {...l} />)}</div>
  ));
}
