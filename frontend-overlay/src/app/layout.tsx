import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Genre Network",
  description: "An explorable map of music taste.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-mono antialiased">{children}</body>
    </html>
  );
}
