import type { Metadata } from 'next'
import { AuthPage } from '@/components/notewise/auth'

export const metadata: Metadata = {
  title: 'Log in — StudyHelp',
  description: 'Sign in UI preview for StudyHelp.',
}

export default function LoginPage() {
  return <AuthPage page="login" />
}
