import type { Metadata } from 'next'
import { MarketingPage } from '@/components/notewise/landing'

export const metadata: Metadata = {
  title: 'How It Works — StudyHelp',
  description:
    'Follow the StudyHelp learning loop: Upload, Understand, Practice, Evaluate, and Improve.',
}

export default function HowItWorksRoutePage() {
  return <MarketingPage page="how-it-works" />
}
