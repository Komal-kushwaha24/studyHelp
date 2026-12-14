import type { Metadata } from 'next'
import { AuthPage } from '@/components/notewise/auth'

export const metadata: Metadata = {
  title: 'Sign up — StudyHelp',
  description: 'Account registration UI preview for StudyHelp.',
}

export default function SignupPage() {
  return <AuthPage page="signup" />
}
