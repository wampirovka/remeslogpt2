"use client";

export function PrintOfferButton() {
  return <button type="button" className="primary-button print-hide" onClick={() => window.print()}>Tisknout / uložit jako PDF</button>;
}
