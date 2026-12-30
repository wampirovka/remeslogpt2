import "./globals.css";

export const metadata = {
  title: "Řemeslo",
  description: "Provozní systém pro řemeslné firmy",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="cs">
      <body>{children}</body>
    </html>
  );
}
