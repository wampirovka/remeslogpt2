"use client";
import { useState } from "react";

export default function Login() {
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const data = new FormData(e.currentTarget);
    const res = await fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: data.get("email"), password: data.get("password") }),
    }).catch(() => null);
    if (res?.ok) {
      const requested = new URLSearchParams(window.location.search).get("callbackURL");
      let destination = "/companies";
      if (requested) {
        try {
          const candidate = new URL(requested, window.location.origin);
          if (candidate.origin === window.location.origin) {
            destination = candidate.pathname + candidate.search + candidate.hash;
          }
        } catch {
          destination = "/companies";
        }
      }
      window.location.href = destination;
    } else setError("Přihlášení se nepodařilo. Zkontrolujte e-mail a heslo.");
  }
  const field = { display: "block", width: "100%", padding: 12, marginBottom: 12, fontSize: 16, boxSizing: "border-box" as const };
  return (
    <main>
      <h1>Přihlášení</h1>
      <form method="post" onSubmit={submit}>
        <label>E-mail<input name="email" type="email" required autoComplete="username" style={field} /></label>
        <label>Heslo<input name="password" type="password" required autoComplete="current-password" style={field} /></label>
        <button style={field}>Přihlásit</button>
        <p role="alert">{error}</p>
      </form>
    </main>
  );
}
