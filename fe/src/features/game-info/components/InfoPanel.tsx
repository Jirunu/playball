import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'

/*
  🔴 **태그는 `h2` 로 두고 크기만 `text-h3` 로 낮춘다.** 문서 구조(`h1` 아래 `h2`)는 맞는데
  `text-h2` 는 상세 제목(`h1`)과 같은 2rem 이라, 그대로 두면 AI 정보 영역이 베팅 카드보다
  중요해 보인다.
*/
// scroll-mt-20 은 sticky 헤더가 제목을 덮지 않게 하는 여백이다 (S15P21A503-706).
// 없으면 길잡이 링크로 도착했는데 제목이 헤더 뒤에 가려 아무 데도 안 간 것처럼 보인다.
const PANEL = 'mt-4 scroll-mt-20 rounded-lg border border-n-100 bg-n-0 p-6'
const NOTE = 'mt-1 text-body-sm text-n-400'

/**
 * AI 정보 영역 세 개가 공유하는 껍데기 (S15P21A503-655 · 접기는 S15P21A503-656).
 *
 * **세 곳에서 실제로 반복되던 모양**이라 추출했다 (`styling.md` §Socket Boundaries). 껍데기가
 * 세 벌로 흩어져 있어 이미 한 곳만 고쳐지는 중이었다 — `LoginNotice` 세 벌 중 한 벌에만
 * `underline-offset-4` 가 붙어 있었다.
 *
 * `startsCollapsed` 를 주면 접힌 채로 시작하고 제목이 여닫는 버튼이 된다. 주지 않으면 늘
 * 펼쳐져 있고 버튼도 없다 — **접을 수 있어야 하는 패널만 접힌다**(`lib/aiPanelVisibility.ts`).
 */
export default function InfoPanel({
  id,
  title,
  note,
  startsCollapsed,
  children,
}: {
  /** `aria-labelledby` 로 제목과 영역을 잇는다. 셋이 한 화면에 있어 이름이 필요하다. */
  id: string
  title: string
  /** 🔴 승부 예측·추천을 제공하지 않는다는 고지. 문구는 부르는 쪽이 준다 */
  note: string
  /** 접힌 채로 시작한다. 이벤트 상태가 정한다 (S15P21A503-656) */
  startsCollapsed?: boolean
  children: ReactNode
}) {
  if (startsCollapsed !== true) {
    return (
      <section aria-labelledby={id} className={PANEL}>
        <h2 id={id} className="text-h3">
          {title}
        </h2>
        <p className={NOTE}>{note}</p>

        <div className="mt-4">{children}</div>
      </section>
    )
  }

  return (
    <CollapsedPanel id={id} title={title} note={note}>
      {children}
    </CollapsedPanel>
  )
}

/**
 * 접힌 채로 시작하는 껍데기.
 *
 * 🔴 **닫혀 있으면 `children` 을 렌더하지 않는다.** 이 한 줄이 이 티켓의 핵심이다 —
 * 패널이 마운트되는 순간 스스로 조회하므로, 그려 두고 숨기기만 하면 **안 보이는 영역이
 * 요청을 보낸다.** 그 요청이 비로그인에게 401 로 돌아오면 멀쩡한 방문자의 세션이 내려간다
 * (S15P21A503-602).
 *
 * 그래서 `<details>` 를 쓰지 않았다. 접근성·키보드가 공짜로 따라오지만 **접힌 동안에도 자식이
 * DOM 에 있다.**
 *
 * 아이콘 대신 **글자로** 여닫는 상태를 말한다 (`styling.md` 의 아이콘 세트 미합의).
 */
function CollapsedPanel({
  id,
  title,
  note,
  children,
}: {
  id: string
  title: string
  note: string
  children: ReactNode
}) {
  const [isOpen, setIsOpen] = useState(false)
  const bodyId = `${id}-body`

  return (
    <section aria-labelledby={id} className={PANEL}>
      {/* 제목이 버튼을 감싼다 — 버튼 안에 제목을 넣으면 `h2` 가 버튼의 내용 모델에 안 맞는다 */}
      <h2 className="text-h3">
        <button
          id={id}
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={() => setIsOpen((previous) => !previous)}
          className="flex w-full items-center justify-between gap-4 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-navy"
        >
          {title}
          <span className="shrink-0 text-body-sm font-normal text-navy-l1 underline underline-offset-4">
            {isOpen ? '접기' : '펼치기'}
          </span>
        </button>
      </h2>
      <p className={NOTE}>{note}</p>

      {isOpen && (
        <div className="mt-4" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  )
}

/**
 * 패널 **안**의 접었다 펴는 구획 (S15P21A503-773 에서 만들고 `-774` 가 두 번째 사용자다).
 *
 * 위 `CollapsedPanel` 이 패널 하나를 통째로 여닫는다면 이쪽은 그 **본문 안의 한 덩어리**다.
 * 사전 정보의 `주요 선수`·`선발 분석`·`최근 라인업`, 중계의 `이닝별 중계`·`타순표` 가 쓴다.
 *
 * 🔴 **여닫기 상태를 스스로 갖지 않는다.** 위에서 받는다 — 안에 두면 부모의 "전체 펼치기" 가
 * 여러 구획을 한꺼번에 뒤집을 방법이 없다.
 *
 * 표시는 **`>` 하나**이고 제목 바로 옆에 붙는다. 열리면 90° 돌아 아래를 가리킨다.
 * `aria-hidden` 으로 보조기술에서는 지운다 — 상태는 `aria-expanded` 가 이미 말한다.
 *
 * ⚠️ 패널 단위 여닫기(`CollapsedPanel`)는 **글자**(`접기`/`펼치기`)로 남아 있다. 영역 전체를
 * 여는 큰 동작이라 이름이 붙어 있는 편이 낫다고 보았다 — 생김새가 갈리는 것은 알고 한 선택이다.
 */
export function PanelSection({
  id,
  title,
  isOpen,
  onToggle,
  children,
}: {
  id: string
  title: string
  isOpen: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const bodyId = `${id}-body`

  return (
    <section aria-labelledby={id} className="mt-6 border-t border-n-100 pt-4">
      <h3 className="text-h5">
        <button
          id={id}
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-navy"
        >
          {title}
          <span
            aria-hidden="true"
            className={`shrink-0 text-body font-normal text-navy-l1 transition-transform ${
              isOpen ? 'rotate-90' : ''
            }`}
          >
            &gt;
          </span>
        </button>
      </h3>

      {isOpen && (
        <div className="mt-3" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  )
}

/**
 * 구획 전체를 한 번에 여닫는 버튼 (S15P21A503-773).
 *
 * 🔴 **패널 머리글이 아니라 본문 맨 위에 둔다.** 머리글 오른쪽에는 이미 `CollapsedPanel` 의
 * `접기`/`펼치기` 가 있고 그것이 `h2` 를 감싼 `button` 안이라, 거기 얹으면 **버튼 안에
 * 버튼**이 된다. 본문 첫 줄이면 패널이 접혀 있을 때 아예 그려지지 않아 충돌하지 않는다.
 */
export function ExpandAllButton({ allOpen, onToggle }: { allOpen: boolean; onToggle: () => void }) {
  return (
    <div className="mb-4 flex justify-end">
      <button
        type="button"
        onClick={onToggle}
        className="rounded-md text-body-sm text-navy-l1 underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-navy"
      >
        {allOpen ? '전체 접기' : '전체 펼치기'}
      </button>
    </div>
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
