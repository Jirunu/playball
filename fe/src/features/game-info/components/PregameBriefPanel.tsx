import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { AuthGate } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import { isEmptyBrief, toPregameRows, type PregameRow } from '@/features/game-info/lib/pregameRows'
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
export default function PregameBriefPanel({ eventId }: { eventId: string }) {
  return (
    <section aria-labelledby="pregame-brief-title" className="mt-10">
      <h2 id="pregame-brief-title" className="text-h2">
        경기 정보
      </h2>
      <p className="mt-1 text-body-sm text-n-400">
        이미 공개된 기록입니다. 승부 예측이나 추천을 제공하지 않습니다.
      </p>

      {/*
        🔴 **로그인한 방문자에게만 조회한다** (S15P21A503-602).

        상세 화면 자체는 공개인데 이 영역만 인증이다. 비로그인으로 부르면 401 이 오고,
        그 코드가 PREGAME_BRIEF_NOT_READY 가 아니라서 error 로 떨어져 "로그인이
        필요합니다" 가 오류 상자로 보였다. 더 나쁜 것은 그 401 이 세션 만료 신호가 되어
        **토큰이 만료된 사용자를 로그아웃시킨다**는 것이다 (AuthGate 주석).

        `loading` 자리표시를 넘기지 않는다 — 아래 PregameBriefBody 에 자체 로딩 문구가
        있어서, 둘 다 그리면 판정이 끝나는 찰나에 문구가 두 번 바뀐다.
      */}
      <div className="mt-4">
        <AuthGate anonymous={<LoginNotice />}>
          <PregameBriefBody eventId={eventId} />
        </AuthGate>
      </div>
    </section>
  )
}

function LoginNotice() {
  return (
    <div className="rounded-lg bg-n-50 p-4">
      <p className="text-body text-n-500">경기 정보는 로그인한 회원에게만 제공됩니다.</p>
      <Link
        to={ROUTE_PATHS.login}
        className="mt-2 inline-block rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy"
      >
        로그인하고 경기 정보 보기
      </Link>
    </div>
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
    return (
      <p className="rounded-lg bg-n-50 p-4 text-body text-n-400">
        이 경기의 정보가 아직 준비되지 않았습니다.
      </p>
    )
  }

  if (state.kind === 'error') {
    return (
      <p className="rounded-lg bg-n-50 p-4 text-body text-n-400">
        {state.error.message}
        {state.error.requestId === undefined ? null : (
          <span className="mt-1 block text-body-sm">요청 번호: {state.error.requestId}</span>
        )}
      </p>
    )
  }

  return <BriefTable brief={state.brief} rows={state.rows} />
}

function BriefTable({ brief, rows }: { brief: PregameBrief; rows: PregameRow[] }) {
  return (
    <>
      {/*
        표로 그린다. 범주가 행이고 팀이 열이라 **두 팀이 같은 줄에서 비교**된다 —
        한쪽 칸이 비어도 행 자체가 사라지지 않아 편향이 생기지 않는다.
      */}
      <table className="w-full table-fixed border-collapse text-body">
        <caption className="sr-only">
          {brief.away.team}와 {brief.home.team}의 경기 전 기록 비교
        </caption>
        <thead>
          <tr className="border-b border-n-200">
            <th scope="col" className="w-1/4 py-2 text-left text-body-sm font-medium text-n-400">
              항목
            </th>
            <th scope="col" className="py-2 text-left">
              {brief.away.team} <span className="text-body-sm text-n-400">(원정)</span>
            </th>
            <th scope="col" className="py-2 text-left">
              {brief.home.team} <span className="text-body-sm text-n-400">(홈)</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-n-100">
              <th scope="row" className="py-2 text-left text-body-sm font-medium text-n-400">
                {row.label}
              </th>
              {/* 양쪽 다 없는 행은 흐리게. 감추지는 않는다 — 감추면 비교 범주가 달라진다 */}
              <td className={row.bothMissing ? 'py-2 text-n-400' : 'py-2'}>{row.away}</td>
              <td className={row.bothMissing ? 'py-2 text-n-400' : 'py-2'}>{row.home}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* 뉴스 요약은 문단이라 표에 넣지 않는다. 두 팀을 같은 모양으로 나란히 둔다 */}
      <div className="mt-6 grid grid-cols-2 gap-4">
        <TeamNews team={brief.away.team} side="원정" summary={brief.away.newsSummary} />
        <TeamNews team={brief.home.team} side="홈" summary={brief.home.newsSummary} />
      </div>

      <p className="mt-4 text-body-sm text-n-400">{formatGeneratedAt(brief.generatedAt)}</p>
    </>
  )
}

function TeamNews({ team, side, summary }: { team: string; side: string; summary: string }) {
  return (
    <div className="rounded-lg bg-n-50 p-4">
      <h3 className="text-body-sm font-medium text-n-400">
        {team} <span className="font-normal">({side})</span>
      </h3>
      {/*
        문자열을 그대로 보여준다. 값이 없으면 "관련 뉴스 없음" 이 오고, LLM 생성이 실패하면
        기사 제목이 그대로 온다 — 받는 쪽에서 구분할 방법이 없다고 계약서가 적었다.
        구분하려 시도하지 않는다.
      */}
      <p className="mt-2 whitespace-pre-line text-body">{summary}</p>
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
