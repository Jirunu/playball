import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'

/**
 * AI 정보 영역 세 개가 공유하는 껍데기 (S15P21A503-655).
 *
 * **세 곳에서 실제로 반복되던 모양**이라 추출했다 (`styling.md` §Socket Boundaries). 껍데기가
 * 세 벌로 흩어져 있어 이미 한 곳만 고쳐지는 중이었다 — `LoginNotice` 세 벌 중 한 벌에만
 * `underline-offset-4` 가 붙어 있었다.
 *
 * 🔴 **`-656`(이벤트 상태별 노출 규칙)이 이 파일을 이어받는다.** 접기/펴기가 붙을 자리도
 * 여기다. 그래서 지금은 **카드 면 · 제목 · 부제까지만** 둔다.
 */
export default function InfoPanel({
  id,
  title,
  note,
  children,
}: {
  /** `aria-labelledby` 로 제목과 영역을 잇는다. 셋이 한 화면에 있어 이름이 필요하다. */
  id: string
  title: string
  /** 🔴 승부 예측·추천을 제공하지 않는다는 고지. 문구는 부르는 쪽이 준다 */
  note: string
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="mt-4 rounded-lg border border-n-100 bg-n-0 p-6">
      {/*
        🔴 **태그는 `h2` 로 두고 크기만 `text-h3` 로 낮춘다.** 문서 구조(`h1` 아래 `h2`)는
        맞는데 `text-h2` 는 상세 제목(`h1`)과 같은 2rem 이라, 그대로 두면 AI 정보 영역이
        베팅 카드보다 중요해 보인다.
      */}
      <h2 id={id} className="text-h3">
        {title}
      </h2>
      <p className="mt-1 text-body-sm text-n-400">{note}</p>

      <div className="mt-4">{children}</div>
    </section>
  )
}

/**
 * 비로그인 안내. 세 패널이 같은 것을 쓴다.
 *
 * 세 영역 모두 로그인한 방문자에게만 조회한다 — 이유는 각 패널의 🔴 주석에 있다
 * (401 이 세션 만료 신호가 되어 **멀쩡한 방문자를 로그아웃시킨다**).
 */
export function PanelLoginNotice({ subject, linkLabel }: { subject: string; linkLabel: string }) {
  return (
    <div className="rounded-md bg-n-50 p-4">
      <p className="text-body text-n-500">{subject}는 로그인한 회원에게만 제공됩니다.</p>
      <Link
        to={ROUTE_PATHS.login}
        className="mt-2 inline-block rounded-md text-body-sm text-navy-l1 underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-navy"
      >
        {linkLabel}
      </Link>
    </div>
  )
}

/**
 * "아직 없음"(404)·오류가 같이 쓰는 상자.
 *
 * 🔴 **둘을 한 상태로 합치지는 않았다.** 404 는 _"생기면 나온다"_ 고 오류는 _"지금 실패했다"_
 * 라 문구가 다르다. 모양만 맞춘다.
 */
export function PanelNotice({ children }: { children: ReactNode }) {
  return <p className="rounded-md bg-n-50 p-4 text-body text-n-400">{children}</p>
}
