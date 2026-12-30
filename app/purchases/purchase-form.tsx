"use client";

import { useState } from "react";

type Line = { key: number; name: string; quantity: string; unit: string; total: string };
let nextKey = 1;

export default function PurchaseForm({ action }: { action: (formData: FormData) => void | Promise<void> }) {
  const [lines, setLines] = useState<Line[]>([{ key: nextKey++, name: "", quantity: "1", unit: "ks", total: "" }]);
  const [itemsJson, setItemsJson] = useState("");
  const estimatedTotal = lines.reduce((sum, line) => sum + (Number(line.total) || 0), 0);

  function updateLine(key: number, field: keyof Omit<Line, "key">, value: string) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, [field]: value } : line));
  }
  function removeLine(key: number) {
    setLines((current) => current.length > 1 ? current.filter((line) => line.key !== key) : current);
  }

  return (
    <form action={action} className="purchase-form" onSubmit={(event) => {
      const form = event.currentTarget;
      const data = new FormData(form);
      const payload = lines.map(({ name, quantity, unit, total }) => ({ name, quantity, unit, total }));
      const hidden = form.elements.namedItem("items_json") as HTMLInputElement | null;
      if (hidden) hidden.value = JSON.stringify(payload);
      setItemsJson(JSON.stringify(payload));
    }}>
      <input type="hidden" name="items_json" value={itemsJson} readOnly />
      <div className="purchase-form-grid">
        <label>Dodavatel<input name="supplier_name" required maxLength={200} placeholder="Název dodavatele" /></label>
        <label>Číslo dokladu dodavatele<input name="supplier_document_number" maxLength={100} placeholder="Např. FV-2026-123" /></label>
        <label>Datum dokladu<input type="date" name="issued_on" required /></label>
        <label>Měna<select name="currency" defaultValue="CZK"><option value="CZK">CZK</option><option value="EUR">EUR</option><option value="USD">USD</option></select></label>
        <label className="purchase-note">Poznámka<input name="note" maxLength={2000} placeholder="Volitelná poznámka" /></label>
      </div>
      <div className="purchase-lines-heading"><h3>Položky dokladu</h3><button type="button" className="secondary-button" onClick={() => setLines((current) => current.length < 50 ? [...current, { key: nextKey++, name: "", quantity: "1", unit: "ks", total: "" }] : current)}>+ Přidat položku</button></div>
      <div className="purchase-lines">
        {lines.map((line, index) => (
          <div className="purchase-line" key={line.key}>
            <span className="purchase-line-number">{index + 1}.</span>
            <label>Materiál / položka<input value={line.name} onChange={(event) => updateLine(line.key, "name", event.target.value)} required maxLength={200} /></label>
            <label>Množství<input type="number" value={line.quantity} onChange={(event) => updateLine(line.key, "quantity", event.target.value)} min="0.001" step="0.001" required /></label>
            <label>Jednotka<input value={line.unit} onChange={(event) => updateLine(line.key, "unit", event.target.value)} maxLength={20} /></label>
            <label>Celkem za položku<input type="number" value={line.total} onChange={(event) => updateLine(line.key, "total", event.target.value)} min="0" step="0.01" required /></label>
            <button type="button" className="remove-line" aria-label="Odebrat položku" onClick={() => removeLine(line.key)}>×</button>
          </div>
        ))}
      </div>
      <div className="purchase-form-footer"><strong>Součet položek: {estimatedTotal.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong><button type="submit">Uložit nákupní doklad</button></div>
    </form>
  );
}
