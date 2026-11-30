import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TVR-Visualizer — Video Editor & Audio Visualizer Studio",
  description:
    "CapCut-style multi-track video editor with a real-time FFT audio visualizer studio, keyframe animation, EQ, GLSL-style effects and deterministic export. 100% local, zero uploads.",
  keywords: [
    "video editor",
    "audio visualizer",
    "FFT",
    "spectrum bars",
    "timeline editor",
    "web editor",
    "music video",
    "TVR-Visualizer",
  ],
  authors: [{ name: "TVR-Visualizer" }],
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/icon-192.png" }],
  },
  appleWebApp: {
    capable: true,
    title: "TVR-Visualizer",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#09090b",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-zinc-950 text-zinc-100`}
      >
        {children}
      </body>
    </html>
  );
}
