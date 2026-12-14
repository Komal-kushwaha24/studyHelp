import type { Metadata } from 'next'
import { MarketingPage } from '@/components/notewise/landing'

export const metadata: Metadata = {
  title: 'About — StudyHelp',
  description:
    'Learn about StudyHelp’s purpose, MissTea document-grounded tutoring philosophy, and connected study loop.',
}

export default function AboutRoutePage() {
  return <MarketingPage page="about" />
}
