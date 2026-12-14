import type { Metadata } from 'next'
import { MarketingPage } from '@/components/notewise/landing'

export const metadata: Metadata = {
  title: 'Features — StudyHelp',
  description:
    'Explore StudyHelp capabilities across document understanding, MissTea tutoring, assessment practice, analytics, and personalized revision.',
}

export default function FeaturesRoutePage() {
  return <MarketingPage page="features" />
}
