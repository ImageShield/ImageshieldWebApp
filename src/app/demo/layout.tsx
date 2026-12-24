import type { Metadata } from "next";

/**
 * Demo mode's pages - the start and the inbox - are for showing the product to
 * colleagues, never for search: robots.txt asks crawlers to stay out, and this tells any
 * that arrive anyway not to index them.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function DemoLayout({ children }: LayoutProps<"/demo">) {
  return children;
}
