import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const incoming = await headers();
  const host = incoming.get("host") ?? "localhost:3000";
  const protocol = host.includes("localhost") ? "http" : "https";
  const image = `${protocol}://${host}/og.png`;
  return {
    title: "ZERO CORE",
    description: "A magnetic polarity strategy game.",
    icons: { icon: "/favicon.svg" },
    openGraph: { title: "ZERO CORE", description: "A magnetic polarity strategy game.", images: [{ url: image, width: 1743, height: 909, alt: "ZERO CORE magnetic strategy game" }] },
    twitter: { card: "summary_large_image", images: [image] },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
