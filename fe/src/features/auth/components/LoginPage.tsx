import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth/model/authContext'
import type { AuthUser } from '@/features/auth/model/types'

const LOGIN_FAILURE_MESSAGE = '아이디 또는 비밀번호를 확인해 주세요.'

export default function LoginPage() {
  // 어댑터를 직접 부르지 않는다. AuthProvider 의 logIn 이 어댑터 호출 · 토큰 저장 ·
  // 전역 상태 갱신을 한 묶음으로 처리한다. 우회하면 토큰만 저장되고 status 가
  // anonymous 로 남아, 라우트 가드가 로그인한 사람을 되돌려 보낸다.
  const { logIn } = useAuth()
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [authenticatedUser, setAuthenticatedUser] = useState<AuthUser | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmitting) return

    setIsSubmitting(true)
    setErrorMessage(null)

    try {
      const user = await logIn({ loginId, password })
      setAuthenticatedUser(user)
      setPassword('')
    } catch {
      // 아이디 존재 여부나 서버의 상세 인증 실패 사유를 화면에 전달하지 않는다.
      setErrorMessage(LOGIN_FAILURE_MESSAGE)
    } finally {
      setIsSubmitting(false)
    }
  }

  if (authenticatedUser !== null) {
    return (
      <section
        className="mx-auto w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-6"
        aria-labelledby="login-success-heading"
      >
        <h1 className="text-2xl font-semibold break-words" id="login-success-heading">
          로그인되었습니다
        </h1>
        <p className="break-words text-slate-600">
          {authenticatedUser.nickname}님, 서비스 이용을 계속할 수 있습니다.
        </p>
      </section>
    )
  }

  return (
    <section className="mx-auto w-full max-w-md space-y-6" aria-labelledby="login-heading">
      <header className="space-y-2">
        <p className="text-sm font-medium text-slate-600">로그인</p>
        <h1 className="text-2xl font-semibold break-words" id="login-heading">
          아이디와 비밀번호를 입력해주세요
        </h1>
      </header>

      <form
        className="space-y-5 rounded-lg border border-slate-200 bg-white p-4 sm:p-6"
        onSubmit={handleSubmit}
      >
        <div className="space-y-2">
          <label className="block font-medium" htmlFor="login-id">
            아이디
          </label>
          <input
            autoComplete="username"
            className="w-full rounded-md border border-slate-300 px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
            disabled={isSubmitting}
            id="login-id"
            maxLength={50}
            name="loginId"
            onChange={(event) => setLoginId(event.target.value)}
            required
            type="text"
            value={loginId}
          />
        </div>

        <div className="space-y-2">
          <label className="block font-medium" htmlFor="login-password">
            비밀번호
          </label>
          <input
            autoComplete="current-password"
            className="w-full rounded-md border border-slate-300 px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
            disabled={isSubmitting}
            id="login-password"
            name="password"
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </div>

        {errorMessage !== null ? (
          <p className="break-words text-sm text-red-700" role="alert">
            {errorMessage}
          </p>
        ) : null}

        <button
          className="w-full rounded-md border border-slate-900 bg-slate-900 px-4 py-2 font-medium text-white outline-none hover:bg-slate-700 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isSubmitting}
          type="submit"
        >
          {isSubmitting ? '로그인 중…' : '로그인'}
        </button>
      </form>

      <p className="text-center text-sm text-slate-600">
        아직 계정이 없나요?{' '}
        <Link
          className="font-medium text-slate-900 underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
          to={ROUTE_PATHS.signup}
        >
          회원가입
        </Link>
      </p>
    </section>
  )
}
