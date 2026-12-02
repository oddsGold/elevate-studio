import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { cookies } from "next/headers";
import { ThemeProvider } from "@admin/context/ThemeContext";
import { THEME_COOKIE, themeFrom } from "@admin/lib/theme";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Admin" },
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const theme = themeFrom((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <html lang="en" className={`${inter.variable} ${theme === "dark" ? "dark" : ""}`}>
      <body className="min-h-screen antialiased">
        <ThemeProvider initialTheme={theme}>{children}</ThemeProvider>
      </body>
    </html>
  );
}
