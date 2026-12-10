import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SpareScrub — spare parts without the meeting",
  description:
    "Upload an OEM spare-parts BOM. SpareScrub reads plant usage, sister equipment, and lead times, then tells you what to stock — and what not to argue about.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans text-ink">{children}</body>
    </html>
  );
}
