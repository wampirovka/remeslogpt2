"use client";

import { useState } from "react";
import { createJob } from "../actions";

type CustomerOption = {
  id: string;
  name: string;
  type: "person" | "company";
  customerAddresses: Array<{
    id: string;
    street: string;
    city: string;
    zip: string;
    country: string;
  }>;
};

export default function JobForm({ customers }: { customers: CustomerOption[] }) {
  const [customerId, setCustomerId] = useState("");
  const selectedCustomer = customers.find((customer) => customer.id === customerId);

  return (
    <form action={createJob} style={{ display: "grid", gap: 12, maxWidth: 520 }}>
      <label>
        Název zakázky
        <input name="title" required maxLength={200} autoFocus style={{ display: "block", width: "100%", padding: 10 }} />
      </label>
      <label>
        Zákazník
        <select
          name="customer_id"
          required
          value={customerId}
          onChange={(event) => setCustomerId(event.target.value)}
          style={{ display: "block", width: "100%", padding: 10 }}
        >
          <option value="" disabled>Vyberte zákazníka</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.name} · {customer.type === "company" ? "firma" : "osoba"}
            </option>
          ))}
        </select>
      </label>
      <label>
        Realizační adresa (volitelné)
        <select
          name="site_address_id"
          defaultValue=""
          disabled={!selectedCustomer || selectedCustomer.customerAddresses.length === 0}
          style={{ display: "block", width: "100%", padding: 10 }}
        >
          <option value="">Bez vybrané adresy</option>
          {selectedCustomer?.customerAddresses.map((address) => (
            <option key={address.id} value={address.id}>
              {address.street}, {address.zip} {address.city}, {address.country}
            </option>
          ))}
        </select>
      </label>
      <p>Zakázka bude založena ve stavu „Poptávka“ a dostane automatické číslo.</p>
      <button type="submit" style={{ padding: 12, cursor: "pointer" }}>Založit zakázku</button>
    </form>
  );
}
