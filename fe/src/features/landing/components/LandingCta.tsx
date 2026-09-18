import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

/*
  버튼 두 모양. design-system §6 의 토큰 수준 제약을 따른다.

  - accent 는 `lime` 면 + **`navy` 글자** — 흰 글씨는 라임 위에서 대비 1.17 로 안 읽힌다
  - secondary 는 테두리가 유일한 식별 수단이라 `navy`(12.27). `n-100`·`n-200` 은 3:1 미달
  - 포커스 링은 `navy` 3px (§6 포커스)

  `/account` 의 충전·인출 버튼과 같은 조합이되 **랜딩은 첫 행동을 받는 자리라 한 단계 크다** —
  글자 `body-lg`(18px), 여백 `px-8 py-4`. §6 은 버튼 글자를 `body`/`body-sm` 으로 적지만
  그 크기로는 32px 짜리 제목 아래에서 눌러야 할 것으로 보이지 않는다.

  🔴 **accent 는 화면당 하나다** (§6). 이 랜딩에서 라임 면은 주 버튼 하나뿐이다.
*/
const BUTTON_BASE =
  'text-body-lg inline-block rounded-md px-8 py-4 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const PRIMARY_BUTTON = `${BUTTON_BASE} bg-lime text-navy hover:bg-lime-d1`
const SECONDARY_BUTTON = `${BUTTON_BASE} border border-navy text-navy hover:bg-n-50`

/**
 * 로그인 여부로 갈리는 다음 행동.
 *
 * 🔴 **리다이렉트하지 않는다** (티켓 완료 기준). 로그인 사용자를 `/events` 로 튕기면
 * 서비스 소개를 다시 볼 방법이 없어지고, 뒤로가기가 곧바로 되돌아온다.
 *
 * `status === 'loading'` 동안 버튼을 그리지 않는다. 헤더와 같은 이유다 — 비로그인용
 * "시작하기" 가 보였다가 "예측 보러가기" 로 바뀌면 새로고침마다 깜빡인다. 자리는
 * `min-h` 로 잡아 둬서 버튼이 나타날 때 아래 내용이 밀리지 않는다.
 *
 * ⚠️ **잔액 칩 줄을 걷어냈다** (S15P21A503-739). 전에는 로그인 상태에서 버튼 위에
 * `포인트 14,250 P · 마일리지 0 M` 이 붙었고, 그것을 위해 이 컴포넌트가 `getMyProfile`
 * 을 불렀다. 랜딩에 필요한 값이 아니고 **정확한 잔액은 `/account` 와 헤더가 맡는다** —
 * 같은 값을 세 곳이 말하면 한 곳만 갱신되는 순간이 생긴다. 조회가 사라져 이 파일은
 * 이제 **API 를 하나도 부르지 않는다.**
 */
export default function LandingCta() {
  const { status, user } = useAuth()

  return (
    // 버튼 한 줄만 남았다. 잔액 칩이 있던 시절의 `min-h-32`(128px)는 그만큼 빈 자리였다.
    <div className="flex min-h-16 flex-col items-start gap-4">
      {status === 'authenticated' && user !== null ? (
        <div className="flex flex-wrap gap-3">
          <Link className={PRIMARY_BUTTON} to={ROUTE_PATHS.events}>
            오늘의 베팅 보러가기
          </Link>
          {/*
            `내 베팅`(3자)을 `내 베팅 확인하기`(8자)로 늘렸다 (S15P21A503-532). 옆 버튼이
            `오늘의 베팅 보러가기` 라 혼자 명사로 끝나면 한 쌍으로 읽히지 않는다 —
            비로그인 쌍(`가입하고 시작하기` / `오늘의 베팅 구경하기`)처럼 둘 다 동사로
            맺는다. 헤더의 `내 베팅` 은 메뉴라 그대로 둔다.
          */}
          <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.myBets}>
            내 베팅 확인하기
          </Link>
        </div>
      ) : null}

      {status === 'anonymous' ? (
        <div className="flex flex-wrap gap-3">
          <Link className={PRIMARY_BUTTON} to={ROUTE_PATHS.signup}>
            가입하고 시작하기
          </Link>
          <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.events}>
            오늘의 베팅 구경하기
          </Link>
        </div>
      ) : null}
    </div>
  )
}
