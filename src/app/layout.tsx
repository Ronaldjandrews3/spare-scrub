import type { Metadata } from "next";
import "./ra.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "SpareScrub | Spare parts planning",
  description:
    "Compare an OEM spare parts list with simulated plant history, review stocking quantities and test supplier delays against a launch budget.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans text-ink">{children}</body>
    </html>
  );
}
