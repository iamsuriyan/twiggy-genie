import type { Metadata, Viewport } from "next";
import { AuthProvider } from "@/components/AuthContext";
import { OrderingProvider } from "@/components/OrderingContext";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Twiggy Genie", template: "%s · Twiggy Genie" },
  description:
    "Order food in six Indian cities by asking for it. Genie follows your diet, allergies and budget, and always shows the bill before it orders.",
};

export const viewport: Viewport = { themeColor: "#f7f6f8" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <AuthProvider>
          <OrderingProvider>{children}</OrderingProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
