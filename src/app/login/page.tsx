import { safeRedirectPath } from '@/utils/safe-redirect'
import LoginForm from './login-form'

interface LoginPageProps {
  searchParams: Promise<{ error?: string; next?: string }>
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { error, next } = await searchParams

  return (
    <LoginForm
      initialError={error === 'recovery'
          ? 'This reset link is invalid or expired. Request another link and open it in the same browser.'
          : error === 'auth' ? 'Sign-in could not be completed. Please try again.' : null}
      redirectTo={safeRedirectPath(next)}
    />
  )
}
