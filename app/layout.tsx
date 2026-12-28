import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ricambi chiari · Confronto fornitori",
  description: "Prototipo locale per confrontare offerte di ricambi da giardinaggio.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}
