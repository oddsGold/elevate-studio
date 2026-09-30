import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ElevateStudio", template: "%s · ElevateStudio" },
  description: "AI video editing in the browser.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
