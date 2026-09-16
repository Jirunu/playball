import { type FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth/model/authContext'
import { ACCENT_BUTTON } from '@/features/auth/components/buttonStyles'

const LOGIN_FAILURE_MESSAGE = '아이디 또는 비밀번호를 확인해 주세요.'

export default function LoginPage() {
  // 어댑터를 직접 부르지 않는다. AuthProvider 의 logIn 이 어댑터 호출 · 토큰 저장 ·
  // 전역 상태 갱신을 한 묶음으로 처리한다. 우회하면 토큰만 저장되고 status 가
  // anonymous 로 남아, 라우트 가드가 로그인한 사람을 되돌려 보낸다.
  const { logIn } = useAuth()
  const navigate = useNavigate()
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmitting) return

    setIsSubmitting(true)
    setErrorMessage(null)

    try {
      await logIn({ loginId, password })
      /*
        성공 화면을 두지 않는다 (S15P21A503-394). "로그인되었습니다" 만 적힌 화면은 사용자가
        읽고 나서 갈 곳을 스스로 찾아야 하는 막다른 길이었다. 헤더가 이미 닉네임으로 로그인을
        알려주므로 알림도 중복이다.

        `replace` 다 — 뒤로가기가 로그인 화면으로 돌아오면 이미 로그인한 사람에게 빈 폼을
        보여준다. 히스토리에서 치운다.
      */
      void navigate(ROUTE_PATHS.home, { replace: true })
    } catch {
      // 아이디 존재 여부나 서버의 상세 인증 실패 사유를 화면에 전달하지 않는다.
      setErrorMessage(LOGIN_FAILURE_MESSAGE)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    /*
      가입 폼과 달리 좁게 둔다. 아이디·비밀번호 두 칸뿐이라 읽는 폭(720)에 놓으면
      가로가 텅 빈다. 문서 §4 의 컨테이너 둘은 "화면 콘텐츠 영역" 과 "읽는 글" 이고
      작은 폼 카드 규격은 아직 없다 — 컴포넌트 티켓에서 정할 때 이 값을 함께 본다.
    */
    <section className="mx-auto w-full max-w-md space-y-6" aria-labelledby="login-heading">
      {/*
        눈썹 문구(`로그인`)를 뺐다 (S15P21A503-394). 바로 아래 제목과 버튼이 이미 로그인
        화면임을 말하는데 왼쪽 위에 같은 말을 한 번 더 두고 있었다.
      */}
      <h1 className="text-h2 break-words" id="login-heading">
        아이디와 비밀번호를 입력해 주세요.
      </h1>

      <form
        className="space-y-4 rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised"
        onSubmit={handleSubmit}
      >
        <div className="space-y-2">
          <label className="block text-body-sm font-medium" htmlFor="login-id">
            아이디
          </label>
          {/* 테두리가 유일한 식별 수단이라 3:1 이 필요하다. n-400 과 navy 만 넘긴다 (§6). */}
          <input
            autoComplete="username"
            className="w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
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
          <label className="block text-body-sm font-medium" htmlFor="login-password">
            비밀번호
          </label>
          <input
            autoComplete="current-password"
            className="w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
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
          <p className="text-body-sm break-words text-failed" role="alert">
            {errorMessage}
          </p>
        ) : null}

        {/* 이 화면의 유일한 accent 다 (§6: 화면당 1개). 이동이 아니라 동작이라 화살표가 없다. */}
        <div className="flex justify-end">
          <button className={ACCENT_BUTTON} disabled={isSubmitting} type="submit">
            {isSubmitting ? '로그인 중…' : '로그인'}
          </button>
        </div>
      </form>

      <div className="space-y-1 text-center text-body-sm text-n-400">
        <p>
          아직 계정이 없나요?{' '}
          <Link
            className="font-medium text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.signup}
          >
            회원가입
          </Link>
        </p>
        {/*
          🔴 **가입 화면에 들어가기 전에 한 번 알린다** (S15P21A503-664). MetaMask 설치는
          확장 설치에 시드구문 백업까지 수 분짜리 일인데, 가입 1단계에 가서야 처음 들으면
          그 자리에서 떠난다. 동선에서 미리 말해 주면 마음의 준비를 하고 온다.

          **accent 를 쓰지 않는다.** 이 화면의 accent 는 `로그인` 버튼 하나다 (§6).
        */}
        <p className="break-words">가입에는 MetaMask 지갑이 필요해요</p>
      </div>
    </section>
  )
}
