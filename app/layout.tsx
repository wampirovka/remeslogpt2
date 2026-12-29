export const metadata = { title: "Řemeslo" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="cs">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "0 auto", padding: 16 }}>{children}</body>
    </html>
  );
}
