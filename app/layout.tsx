import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ricambi chiari · Confronto fornitori",
  description: "Confronta le offerte dei fornitori di ricambi da giardinaggio.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}
