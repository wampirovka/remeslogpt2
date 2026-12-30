import Link from "next/link";
import { headers } from "next/headers";
import { auth } from "../../../lib/auth";
import { redeemCustomerPortalInvite } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" };

export default async function AcceptPortalInvitePage({searchParams}:{searchParams:Promise<{token?:string}>}) {
  const {token=""} = await searchParams;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return <main className="app-shell"><h1>Neplatná pozvánka</h1><p>Odkaz nemá správný formát.</p></main>;
  }
  const session = await auth.api.getSession({headers:await headers()});
  const callbackURL = "/portal/accept?token=" + encodeURIComponent(token);
  if (!session?.user?.id) {
    return <main className="app-shell">
      <div className="eyebrow">ZÁKAZNICKÝ PORTÁL</div>
      <h1>Přijmout pozvánku</h1>
      <p>Pro přijetí pozvánky se přihlaste účtem se stejnou e-mailovou adresou, na kterou byla pozvánka vystavena.</p>
      <Link className="primary-button" href={"/login?callbackURL=" + encodeURIComponent(callbackURL)}>Přihlásit se</Link>
    </main>;
  }
  if (!session.user.emailVerified) {
    return <main className="app-shell"><h1>Ověřte svůj e-mail</h1><p>Než přijmete pozvánku, musí být e-mailová adresa vašeho účtu ověřena.</p></main>;
  }
  return <main className="app-shell">
    <div className="eyebrow">ZÁKAZNICKÝ PORTÁL</div>
    <h1>Přijmout pozvánku</h1>
    <p>Pozvánka se jednorázově přiřadí k vašemu přihlášenému účtu a ověřené e-mailové adrese.</p>
    <form action={redeemCustomerPortalInvite}>
      <input type="hidden" name="token" value={token}/>
      <button className="primary-button" type="submit">Přijmout pozvánku</button>
    </form>
  </main>;
}
