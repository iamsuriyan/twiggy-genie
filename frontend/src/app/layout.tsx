import type { Metadata } from "next";
import localFont from "next/font/local";
import { AuthProvider } from "@/components/AuthContext";
import "./globals.css";

// Fonts come from npm rather than Google at build time, so a deploy cannot fail on a font download.
const fraunces = localFont({
  src: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-fraunces",
  display: "swap",
});

const jakarta = localFont({
  src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-jakarta",
  display: "swap",
});

const jetbrains = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Twiggy Genie — Safe AI Food Ordering over MCP",
  description:
    "Order food across 6 Indian cities with code-enforced allergen, diet, budget, and prompt-injection guardrails over Model Context Protocol.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${fraunces.variable} ${jakarta.variable} ${jetbrains.variable}`}
    >
      <body className="min-h-screen antialiased selection:bg-[#d94b28]/15 selection:text-[#191512]">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
