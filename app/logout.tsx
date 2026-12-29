"use client";

export default function Logout() {
  async function logout() {
    await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    window.location.href = "/login";
  }
  return <button onClick={logout}>Odhlásit</button>;
}
