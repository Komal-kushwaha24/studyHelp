import type { Metadata } from 'next'
import { AuthPage } from '@/components/notewise/auth'

export const metadata: Metadata = {
  title: 'Forgot password — StudyHelp',
  description: 'Password recovery UI preview for StudyHelp.',
}

export default function ForgotPasswordPage() {
  return <AuthPage page="forgot-password" />
}
