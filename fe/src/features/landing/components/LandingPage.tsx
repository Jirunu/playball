import { useEffect } from 'react'

import HeroPrompt from '@/features/landing/components/HeroPrompt'
import LandingCta from '@/features/landing/components/LandingCta'
import PlayballHero from '@/features/landing/components/PlayballHero'

/**
 * 3단계 흐름. **지금 화면 구성이 그대로 이 순서다** — 충전(`/charge`) → 참가(`/events`)
 * → 수령(`/me/bets`). 없는 기능을 그리지 않는다.
 *
 * ⚠️ 응모(래플)는 넣지 않는다. 화면이 자리표시뿐이라 지금 소개하면 없는 기능을 약속하는
 * 셈이 된다 (티켓 2026-09-09 갱신 사항).
 */
const STEPS = [
  {
    title: '포인트를 충전한다',
    body: '테스트 토큰으로 포인트를 채운다. 충전 내역과 잔액은 내 정보에서 확인한다.',
  },
  {
    title: '예측에 참가한다',
    body: 'KBO 경기마다 열린 예측을 골라 포인트를 건다. 참가 기록은 마감 전에 체인에 남는다.',
  },
  {
    title: '정산 후 수령한다',
    body: '경기 결과가 확정되면 정산이 끝나고, 받을 몫이 있으면 내 베팅에서 수령한다.',
  },
] as const

/*
  ⚠️ 카피 금지어 — "적중률" · "승리 예측" · "AI 추천".

  이 서비스에서 AI 는 **정보 제공만** 하고 예측·확률 단정·추천을 하지 않는 것이 원칙이다
  (루트 `CLAUDE.md` §7). 랜딩이 그 반대로 읽히면 서비스 성격 자체가 어긋나 보인다.
*/

export default function LandingPage() {
  /*
    라우터로 `/` 에 되돌아오면 스크롤 위치가 남아 **히어로 중간부터** 시작된다. 투구가
    이미 끝나 있거나 화이트아웃 상태로 첫 화면이 열리는 것이라, 연출이 통째로 날아간다.

    `<ScrollRestoration/>` 을 쓰지 않는 것은 그것이 앱 전역 동작을 바꾸기 때문이다 —
    다른 화면은 지금 스크롤 복원으로 곤란한 점이 없다.
  */
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  return (
    <>
      <PlayballHero />

      {/*
        히어로가 임팩트에서 멈추면 그 위로 말풍선이 걸쳐 앉는다. 무대 하단이 `pb-fade` 로
        캔버스 색(`n-25`)에 풀려 있어 경계가 보이지 않는다.
      */}
      <HeroPrompt />

      {/*
        🔴 **첫 화면에는 글자가 없다** (2026-09-11 결정 D). 스크롤 0 에서는 투구 프레임만
        보이고, 서비스 설명은 히어로를 지나야(680vh) 나온다. "처음 온 사람이 무엇을 하는
        서비스인지 알 수 있다" 는 완료 기준을 이 블록이 전담한다.
      */}
      <section className="max-w-read pt-16">
        <h1 className="text-h1">경기 결과를 예측하고, 그 기록을 체인에서 확인한다</h1>
        <p className="mt-4 text-body-lg text-n-500">
          KBO 경기 결과를 예측해 참가하고, 참가·결과 확정·정산이 블록체인에 그대로 남는
          서비스입니다.
        </p>
        <div className="mt-8">
          <LandingCta />
        </div>
      </section>

      {/* 섹션 사이 큰 구분은 `*-16`(64px). design-system §4 spacing. */}
      <section className="pt-16">
        <h2 className="text-h2">어떻게 참가하나</h2>
        {/*
          카드 셋. `max-w-content` 안이라 1200px 를 다 쓴다 — 읽는 글이 아니라 나란히
          비교하는 블록이다.

          radius 는 바깥이 클수록 크다(§7-8). 카드는 `rounded-lg`(24), 안의 번호 뱃지는
          `rounded-full` 이라 관계가 어긋나지 않는다.
        */}
        <ol className="mt-6 grid grid-cols-3 gap-6">
          {STEPS.map((step, index) => (
            <li
              className="rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised"
              key={step.title}
            >
              {/*
                번호는 `navy` 면 + 흰 글자다. 라임을 쓰지 않는 것은 화면당 라임 면이
                하나(주 버튼)여야 하기 때문이다 (design-system §6).

                `aria-hidden` 인 이유 — `<ol>` 이 이미 순서를 전달한다. 스크린리더가
                "1, 1. 포인트를 충전한다" 로 두 번 읽지 않게 한다.
              */}
              <span
                aria-hidden="true"
                className="text-body-sm inline-flex h-8 w-8 items-center justify-center rounded-full bg-navy font-medium text-n-0 tabular-nums"
              >
                {index + 1}
              </span>
              <h3 className="text-h4 mt-4">{step.title}</h3>
              <p className="mt-2 text-body text-n-500">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="pt-16">
        {/*
          네이비 면. 캔버스(`n-25`)와 카드(`n-0`) 사이에서 이 블록만 잉크색으로 뒤집어
          "여기가 다른 이야기" 임을 만든다. 모달이 아니므로 `rounded-xl`(32) 이 아니라
          섹션 프레임으로서 같은 32 를 쓴다 — 안의 어떤 요소보다 크다.

          면 위 글자는 `n-0` 하나로 간다. 라임 글자는 쓰지 않는다 (§7-2 "라임은 면으로만").
        */}
        <div className="rounded-xl bg-navy p-12 text-n-0">
          <h2 className="text-h2">왜 블록체인인가</h2>
          <p className="max-w-read mt-4 text-body-lg">
            참가 기록과 결과 확정, 정산이 모두 스마트 컨트랙트에서 처리됩니다. 운영자가 결과를
            바꾸거나 정산을 되돌릴 수 없고, 누구나 같은 기록을 조회할 수 있습니다.
          </p>
        </div>
      </section>

      {/*
        🔴 **이 문단이 없으면 도박 서비스로 읽힌다.** 티켓이 명시적으로 요구한 고지다.

        `pending` 계열(주의)을 쓴다 — `failed`(빨강)는 시스템 오류 전용이고, 이건 오류가
        아니라 주의사항이다 (design-system §2 의미 배정). 배경 `pending-bg` 위에 같은
        계열 `pending` 글자로 대비 5.00 이 나온다.

        색만으로 전달하지 않도록 제목 문구를 함께 둔다 (§7-10).
      */}
      <section className="pt-16 pb-12">
        <div className="max-w-read rounded-lg bg-pending-bg p-6">
          <h2 className="text-h5 text-pending">실제 돈이 오가지 않습니다</h2>
          <p className="mt-2 text-body text-pending">
            이 서비스의 포인트와 토큰은 테스트용입니다. 현금으로 충전하거나 환전할 수 없고, 예측에
            참가해도 실제 금전적 이득이나 손실이 발생하지 않습니다.
          </p>
        </div>
      </section>
    </>
  )
}
