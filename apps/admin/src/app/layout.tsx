import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getLocale } from '@/lib/session';
import './globals.css';

export const metadata: Metadata = {
  title: 'VRUMBORA Admin',
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={(await getLocale()).split('-')[0]}>
      <body>{children}</body>
    </html>
  );
}
