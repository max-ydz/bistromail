import type { Metadata } from "next";
import { DM_Sans, Fraunces } from "next/font/google";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const fraunces = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

export const metadata: Metadata = {
  title: "BistroMail — Assistant mails & factures pour la restauration",
  description:
    "Retrouvez instantanément vos factures, fournisseurs et mails professionnels dans votre boîte Gmail.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="fr"
      className={`${dmSans.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[#FAF8F5] text-[#1C1917] font-sans selection:bg-[#B84A27]/15 selection:text-[#1C1917]">
        {children}
      </body>
    </html>
  );
}
