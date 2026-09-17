import { useEffect, useState } from 'react'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { AuthGate } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import InfoPanel, { PanelLoginNotice, PanelNotice } from '@/features/game-info/components/InfoPanel'
import { isEmptyBrief, toPregameRows, type PregameRow } from '@/features/game-info/lib/pregameRows'
import { teamAccentOf, teamLogoOf } from '@/features/game-info/lib/teamAccent'
import { PREGAME_BRIEF_NOT_READY, type PregameBrief } from '@/features/game-info/model/types'

type PanelState =
  | { kind: 'loading' }
  | { kind: 'ready'; brief: PregameBrief; rows: PregameRow[] }
  /** 아직 안 채워졌거나 표에 쓸 값이 하나도 없다. 오류가 아니다. */
  | { kind: 'unavailable' }
  | { kind: 'error'; error: ErrorView }

/**
 * 경기 사전 정보 영역 (S15P21A503-323).
 *
 * **스스로 조회하고 자기 영역의 실패만 처리한다.** 상세 화면이 사전 정보 때문에 통째로
 * 죽으면 안 되므로 상위에서 데이터를 내려받지 않는다.
 *
 * 🔴 **승패 예측·확률·추천 문구를 넣지 않는다** (`ai/CLAUDE.md`). 여기 있는 것은 전부 이미
 * 공개된 사실이고, 판단은 사용자 몫이다.
 */
export default function PregameBriefPanel({
  eventId,
  startsCollapsed,
}: {
  eventId: string
  /** 이벤트 상태가 정한다 (S15P21A503-656) */
  startsCollapsed?: boolean
}) {
  return (
    <InfoPanel
      id="pregame-brief-title"
      title="경기 정보"
      startsCollapsed={startsCollapsed}
      note="이미 공개된 기록입니다. 승부 예측이나 추천을 제공하지 않습니다."
    >
      {/*
        🔴 **로그인한 방문자에게만 조회한다** (S15P21A503-602).

        상세 화면 자체는 공개인데 이 영역만 인증이다. 비로그인으로 부르면 401 이 오고,
        그 코드가 PREGAME_BRIEF_NOT_READY 가 아니라서 error 로 떨어져 "로그인이
        필요합니다" 가 오류 상자로 보였다. 더 나쁜 것은 그 401 이 세션 만료 신호가 되어
        **토큰이 만료된 사용자를 로그아웃시킨다**는 것이다 (AuthGate 주석).

        `loading` 자리표시를 넘기지 않는다 — 아래 PregameBriefBody 에 자체 로딩 문구가
        있어서, 둘 다 그리면 판정이 끝나는 찰나에 문구가 두 번 바뀐다.
      */}
      <AuthGate
        anonymous={<PanelLoginNotice subject="경기 정보" linkLabel="로그인하고 경기 정보 보기" />}
      >
        <PregameBriefBody eventId={eventId} />
      </AuthGate>
    </InfoPanel>
  )
}

/** 🔴 조회는 여기서만 한다. AuthGate 가 인증된 방문자에게만 이 컴포넌트를 마운트한다. */
function PregameBriefBody({ eventId }: { eventId: string }) {
  const [state, setState] = useState<PanelState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    void gameInfoAdapter.getPregameBrief(eventId, controller.signal).then(
      (brief) => {
        if (controller.signal.aborted) return
        const rows = toPregameRows(brief)
        // 표에 값이 하나도 없으면 빈 표를 그리지 않는다 (완료 기준 3).
        setState(isEmptyBrief(rows) ? { kind: 'unavailable' } : { kind: 'ready', brief, rows })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return

        /*
          404 가 두 이유로 온다 (계약서 §3).
            PREGAME_BRIEF_NOT_READY → 아직 안 채워짐. 이 영역만 접는다
            NOT_FOUND               → 이벤트 자체가 없음. 상세 화면 전체의 문제라
                                      여기서 다루지 않고 오류로 넘긴다
        */
        if (cause instanceof ApiError && cause.code === PREGAME_BRIEF_NOT_READY) {
          setState({ kind: 'unavailable' })
          return
        }

        setState({ kind: 'error', error: toErrorView(cause, '경기 정보를 불러오지 못했습니다.') })
      },
    )

    return () => controller.abort()
  }, [eventId])

  return (
    <div aria-live="polite" aria-busy={state.kind === 'loading'}>
      <PanelBody state={state} />
    </div>
  )
}

function PanelBody({ state }: { state: PanelState }) {
  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">경기 정보를 불러오는 중입니다…</p>
  }

  if (state.kind === 'unavailable') {
    return <PanelNotice>이 경기의 정보가 아직 준비되지 않았습니다.</PanelNotice>
  }

  if (state.kind === 'error') {
    return (
      <PanelNotice>
        {state.error.message}
        {state.error.requestId === undefined ? null : (
          <span className="mt-1 block text-body-sm">요청 번호: {state.error.requestId}</span>
        )}
      </PanelNotice>
    )
  }

  return <BriefTable brief={state.brief} rows={state.rows} />
}

/**
 * 좌우 대칭 비교표 (S15P21A503-655).
 *
 * 범주가 **가운데**에 서고 두 팀 값이 중앙선에서 좌우로 갈린다. 전에는 `항목 | 원정 | 홈` 이라
 * 값 두 개가 화면 왼쪽 절반에 몰려 있어서 **같은 눈높이에서 맞붙지 않았다.**
 *
 * 🔴 **표 구조는 그대로다** — 범주가 행이고 양쪽이 팀이라 한쪽 칸이 비어도 행 자체가
 * 사라지지 않는다. 감추면 값이 있는 팀만 그 범주가 보여서 비교가 기운다 (선별 편향 금지).
 *
 * 🔴 **값에 비례하는 막대를 그리지 않는다.** `lib/pregameRows.ts` 가 문자열을 파싱하지 않기로
 * 정해 뒀다 — `순위 '3'`·`승률 '0.533'` 을 숫자로 뽑는 순간 AI 표기가 바뀌면 조용히 깨진다.
 * **구단색은 "어느 쪽이 어느 팀인지" 만 말한다.**
 */
function BriefTable({ brief, rows }: { brief: PregameBrief; rows: PregameRow[] }) {
  return (
    <>
      {/*
        🔴 **엠블럼을 표 뒤에 깐다** (S15P21A503-655). 값이 중앙선 쪽으로 붙는 좌우 대칭
        표라 바깥쪽 절반이 늘 비어 있다 — 거기에 큰 엠블럼을 **연하게** 둔다.

        표가 `relative` 라 워터마크 위에 그려진다 (둘 다 위치 지정 요소일 때 나중 것이
        위로 온다). 겹치는 자리는 거의 없지만, 겹쳐도 10% 면 글자를 가리지 않는다.
      */}
      <div className="relative">
        <TeamWatermark team={brief.away.team} side="left" />
        <TeamWatermark team={brief.home.team} side="right" />

        <table className="relative w-full table-fixed border-collapse text-body">
          <caption className="sr-only">
            {brief.away.team}와 {brief.home.team}의 경기 전 기록 비교
          </caption>
          <thead>
            <tr>
              <TeamHeader team={brief.away.team} side="원정" align="left" />
              {/* 가운데 열에는 머리글을 두지 않는다. 행마다 범주 이름이 `th` 로 들어간다 */}
              <th scope="col" className="w-24 pb-3">
                <span className="sr-only">항목</span>
              </th>
              <TeamHeader team={brief.home.team} side="홈" align="right" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-n-100">
                {/* 양쪽 다 없는 행은 흐리게. 감추지는 않는다 — 감추면 비교 범주가 달라진다 */}
                <td className={`py-2.5 text-right ${row.bothMissing ? 'text-n-400' : ''}`}>
                  {row.away}
                </td>
                <th
                  scope="row"
                  className="py-2.5 text-center text-body-sm font-medium whitespace-nowrap text-n-400"
                >
                  {row.label}
                </th>
                <td className={`py-2.5 text-left ${row.bothMissing ? 'text-n-400' : ''}`}>
                  {row.home}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 뉴스 요약은 문단이라 표에 넣지 않는다. 두 팀을 같은 모양으로 나란히 둔다 */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <TeamNews team={brief.away.team} side="원정" summary={brief.away.newsSummary} />
        <TeamNews team={brief.home.team} side="홈" summary={brief.home.newsSummary} />
      </div>

      <p className="mt-4 text-body-sm text-n-400">{formatGeneratedAt(brief.generatedAt)}</p>
    </>
  )
}

/**
 * 표 뒤에 깔리는 큰 엠블럼 (S15P21A503-655).
 *
 * 🔴 **순수한 장식이다.** `alt=""` + `aria-hidden` 으로 보조기술에서 지운다 — 팀 이름은
 * 머리글과 `caption` 에 글자로 있고, 이 그림은 같은 말을 흐리게 반복할 뿐이다. 클릭도
 * 가로채지 않는다(`pointer-events-none`).
 *
 * **10% 로 둔다.** 더 진하면 값 읽기를 방해하고, 더 옅으면 보이지 않는다. 구단색이 검정에
 * 가까운 팀(KT·두산)과 밝은 팀(한화)이 같은 값에서 비슷하게 읽히는 지점이다.
 *
 * 좁은 화면에서는 **그리지 않는다** — 값이 화면 끝까지 차서 깔 자리가 없다.
 */
function TeamWatermark({ team, side }: { team: string; side: 'left' | 'right' }) {
  const logo = teamLogoOf(team)
  if (logo === undefined) return null

  return (
    <img
      aria-hidden="true"
      alt=""
      src={logo}
      className={`pointer-events-none absolute top-1/2 hidden w-40 -translate-y-1/2 opacity-10 select-none sm:block lg:w-52 ${
        side === 'left' ? 'left-0' : 'right-0'
      }`}
    />
  )
}

/**
 * 팀 머리글 — 이름 · 원정/홈 · 구단색 띠.
 *
 * 띠는 **장식이 아니라 좌우를 구분하는 표시**다. 그래서 색을 모르면 회색으로 두고 지어내지
 * 않는다 — 팀 이름이 글자로 함께 있어 색이 유일한 전달 수단은 아니다.
 *
 * 🔴 **여기에는 작은 엠블럼을 두지 않는다.** 같은 팀 로고가 머리글과 워터마크로 두 번 나오면
 * 어지럽다. 이 영역에서 로고는 `TeamWatermark` 하나다 (중계 스코어보드는 워터마크가 없어서
 * 거기서는 로고를 또렷하게 쓴다).
 */
function TeamHeader({
  team,
  side,
  align,
}: {
  team: string
  side: string
  align: 'left' | 'right'
}) {
  const color = teamAccentOf(team)

  return (
    <th scope="col" className={`pb-3 ${align === 'left' ? 'text-left' : 'text-right'}`}>
      <span
        aria-hidden="true"
        className="mb-2 block h-1 rounded-full bg-n-300"
        style={color === undefined ? undefined : { backgroundColor: color }}
      />
      <span className="break-keep text-h5">{team}</span>{' '}
      <span className="text-body-sm font-normal text-n-400">({side})</span>
    </th>
  )
}

/**
 * 팀 뉴스 상자 — 왼쪽 굵은 구단색 띠 + 옅은 구단색 면 (S15P21A503-655).
 *
 * 전에는 두 상자가 똑같은 회색이라 **어느 쪽이 어느 팀 글인지 제목을 읽어야만 알았다.**
 * 위 비교표와 같은 색표를 써서 눈으로 먼저 갈리게 한다.
 *
 * 🔴 **색은 면과 띠로만 쓰고 글자에는 안 쓴다.** 본문 대비 기준은 4.5:1 인데 한화
 * (`#FC4E00`)가 3.37 이라 구단색 글씨는 읽기 어려워진다 (`lib/teamColor.ts` 대비표).
 * 면은 `14`(8% 알파)라 어느 구단색이든 거의 흰 바탕이 되어 본문 대비가 그대로 남는다 —
 * `-653` 이 선택된 선택지 카드에 쓰는 것과 같은 값이다.
 *
 * 제목은 표 머리글과 같은 모양(`text-h5` + 회색 원정/홈)으로 맞췄다. 전에는 14px 회색이라
 * 본문보다도 흐렸다.
 */
function TeamNews({ team, side, summary }: { team: string; side: string; summary: string }) {
  const color = teamAccentOf(team)

  return (
    <div
      className="rounded-md border-l-4 border-n-300 bg-n-50 p-4"
      style={
        color === undefined ? undefined : { borderLeftColor: color, backgroundColor: `${color}14` }
      }
    >
      <h3 className="break-words text-h5">
        {team} <span className="text-body-sm font-normal text-n-400">({side})</span>
      </h3>
      {/*
        문자열을 그대로 보여준다. 값이 없으면 "관련 뉴스 없음" 이 오고, LLM 생성이 실패하면
        기사 제목이 그대로 온다 — 받는 쪽에서 구분할 방법이 없다고 계약서가 적었다.
        구분하려 시도하지 않는다.
      */}
      <p className="mt-2 text-body break-keep whitespace-pre-line text-n-500">{summary}</p>
    </div>
  )
}

/**
 * "N시간 전 기준" 으로 적는다. 사전 정보는 미리 만들어 둔 값이라 **언제 만든 것인지**가
 * 함께 보여야 사용자가 신선도를 판단할 수 있다 (계약서 §2-1).
 */
function formatGeneratedAt(iso: string): string {
  const generated = new Date(iso)
  if (Number.isNaN(generated.getTime())) return '기준 시각을 알 수 없습니다.'

  const hours = Math.floor((Date.now() - generated.getTime()) / (1000 * 60 * 60))
  if (hours < 1) return '방금 기준'
  if (hours < 24) return `${hours}시간 전 기준`

  return `${Math.floor(hours / 24)}일 전 기준`
}
