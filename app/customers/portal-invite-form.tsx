"use client";

import { useActionState } from "react";
import { createCustomerPortalInvite, type PortalInviteState } from "./portal-invite-actions";

const initialState: PortalInviteState = {};

export function PortalInviteForm({ customerId }: { customerId: string }) {
  const [state, formAction, pending] = useActionState(createCustomerPortalInvite, initialState);
  return (
    <form action={formAction} className="form-grid">
      <input type="hidden" name="customer_id" value={customerId} />
      <label>E-mail zákazníka
        <input name="email" type="email" required maxLength={320} autoComplete="email" />
      </label>
      <p className="muted">Odkaz platí 24 hodin. Zákazník se musí přihlásit účtem se stejnou ověřenou e-mailovou adresou. Pozvánka se sama e-mailem neposílá.</p>
      <button className="primary-button" type="submit" disabled={pending}>
        {pending ? "Vytvářím odkaz…" : "Vytvořit jednorázový odkaz"}
      </button>
      {state.error && <p role="alert">{state.error}</p>}
      {state.inviteUrl && <section aria-live="polite">
        <p><strong>Jednorázový odkaz je připraven.</strong> Zobrazí se pouze nyní, proto jej zákazníkovi bezpečně předejte.</p>
        <p><a href={state.inviteUrl}>{state.inviteUrl}</a></p>
      </section>}
    </form>
  );
}
