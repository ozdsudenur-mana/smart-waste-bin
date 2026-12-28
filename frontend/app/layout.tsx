import type { Metadata } from "next";
import "@fontsource-variable/figtree";
import "@fontsource-variable/unbounded";
import "./globals.css";

export const metadata: Metadata = {
  title: "Akıllı çöp kutusu",
  description: "Cam ve plastiği kamerayla ayıran çöp kutusu",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  );
}
