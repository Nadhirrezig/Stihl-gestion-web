"use client";

import JsBarcode from "jsbarcode";
import { useEffect, useRef } from "react";

const isEan13 = (code: string) => /^[0-9]{13}$/.test(code);

/** Code-barres : EAN-13 pour les codes internes (préfixe 2), Code 128 pour les autres. */
export function BarcodeSvg({ value, height = 40 }: { value: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    try {
      JsBarcode(ref.current, value, { format: isEan13(value) ? "EAN13" : "CODE128", height, width: 1.4, fontSize: 12, margin: 0 });
    } catch {
      JsBarcode(ref.current, value, { format: "CODE128", height, width: 1.4, fontSize: 12, margin: 0 });
    }
  }, [value, height]);
  return <svg ref={ref} />;
}
