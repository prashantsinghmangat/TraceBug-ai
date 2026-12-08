import type { Metadata } from "next";

// The SDK's hidden iframe (page.tsx is a client component, so its metadata lives here).
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function SdkBridgeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
