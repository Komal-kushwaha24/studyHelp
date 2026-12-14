import type { Metadata, Viewport } from 'next'
import { Geist } from 'next/font/google'
import type { ReactNode } from 'react'
import { AppStateProvider } from '@/components/notewise/app-state'
import './globals.css'

const geist = Geist({ subsets: ['latin'], variable: '--font-geist' })

export const metadata: Metadata = {
  title: 'StudyHelp — Turn Your Study Material Into Your Personal Learning Journey',
  description:
    'Upload your notes and PDFs, understand difficult concepts with MissTea, practise what you learn and discover what to revise next.',
}

export const viewport: Viewport = {
  themeColor: '#f8f9fc',
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`bg-background ${geist.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans antialiased">
        <AppStateProvider>{children}</AppStateProvider>
      </body>
    </html>
  )
}
