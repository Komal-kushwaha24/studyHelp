import type { Metadata } from 'next'
import { PremiumLanding } from '@/components/notewise/premium-landing'

export const metadata: Metadata = {
  title: 'StudyHelp — Turn Your Study Material Into Your Personal Learning Journey',
  description:
    'Upload your notes and PDFs, organize course materials, practice with quizzes and flashcards, and spot weak topics early.',
}

export default function HomePage() {
  return <PremiumLanding />
}
