import { useEffect, useState } from 'react'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { AuthGate } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import InfoPanel, { PanelLoginNotice, PanelNotice } from '@/features/game-info/components/InfoPanel'
import { RESULT_SUMMARY_NOT_READY, type ResultSummary } from '@/features/game-info/model/types'

type PanelState =
  | { kind: 'loading' }
  | { kind: 'ready'; summary: ResultSummary }
  /** 아직 안 만들어졌다. 오류가 아니다. */
  | { kind: 'unavailable' }
  | { kind: 'error'; error: ErrorView }

/**
 * 경기 종료 후 요약 영역 (S15P21A503-582).
 *
 * **스스로 조회하고 자기 영역의 실패만 처리한다.** 상세 화면이 요약 때문에 통째로 죽으면 안
 * 되므로 상위에서 데이터를 내려받지 않는다 (사전 정보·중계와 같은 이유).
 *
 * 🔴 **`game.status === 'FINISHED'` 일 때만 이 컴포넌트가 붙는다.** 그 조건은 부르는 쪽
 * (`PublicEventDetail`)에 있고, 이유도 거기 적혀 있다 — 끝나지 않은 경기에 "아직 준비되지
 * 않았습니다" 를 띄우면 오지 않을 것을 기다리게 만든다.
 *
 * 🔴 **승패 예측·추천 문구를 넣지 않는다** (`ai/CLAUDE.md`). `summary` 는 AI 가 양 팀에
 * 균형을 맞춰 쓴 문단이고, 프론트는 **그대로 렌더한다** — 자르거나 일부만 강조하지 않는다.
 * 화면이 새로 만드는 표현(제목·부제)에도 예측·추천을 넣지 않는다.
 */
export default function ResultSummaryPanel({
  eventId,
  startsCollapsed,
}: {
  eventId: string
  /** 이벤트 상태가 정한다 (S15P21A503-656) */
  startsCollapsed?: boolean
}) {
  return (
    <InfoPanel
      id="result-summary-title"
      title="경기 결과 요약"
      startsCollapsed={startsCollapsed}
      note="경기 기록을 바탕으로 정리한 내용입니다. 승부 예측이나 추천을 제공하지 않습니다."
    >
      {/*
        🔴 **로그인한 방문자에게만 조회한다** (S15P21A503-602). 상세 화면 자체는 공개인데 이
        영역만 인증이다. 비로그인으로 부르면 401 이 세션 만료 신호가 되어 **토큰이 만료된
        방문자를 로그아웃시킨다** — 자세한 이유는 `AuthGate` 주석.

        `loading` 자리표시를 넘기지 않는다 — 아래 본문에 자체 로딩 문구가 있어서, 둘 다
        그리면 판정이 끝나는 찰나에 문구가 두 번 바뀐다 (사전 정보와 같은 판단).
      */}
      <AuthGate
        anonymous={
          <PanelLoginNotice subject="경기 결과 요약" linkLabel="로그인하고 결과 요약 보기" />
        }
      >
        <ResultSummaryBody eventId={eventId} />
      </AuthGate>
    </InfoPanel>
  )
}

/** 🔴 조회는 여기서만 한다. `AuthGate` 가 인증된 방문자에게만 이 컴포넌트를 마운트한다. */
function ResultSummaryBody({ eventId }: { eventId: string }) {
  const [state, setState] = useState<PanelState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    void gameInfoAdapter.getResultSummary(eventId, controller.signal).then(
      (summary) => {
        if (controller.signal.aborted) return
        setState({ kind: 'ready', summary })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return

        /*
          404 가 두 이유로 온다 (컨트롤러 주석).
            RESULT_SUMMARY_NOT_READY → 아직 안 만들어짐. 이 영역만 접는다
            NOT_FOUND                → 이벤트 자체가 없음. 상세 화면 전체의 문제라
                                       여기서 다루지 않고 오류로 넘긴다
        */
        if (cause instanceof ApiError && cause.code === RESULT_SUMMARY_NOT_READY) {
          setState({ kind: 'unavailable' })
          return
        }

        setState({
          kind: 'error',
          error: toErrorView(cause, '경기 결과 요약을 불러오지 못했습니다.'),
        })
      },
    )

    // ⚠️ 폴링하지 않는다. 하루에 한 번(경기 다음 날 자정) 생기는 값이라 화면을 열어 둔 채
    //    기다릴 이유가 없다 — 중계와 다른 점이다.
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
    return <p className="text-body text-n-400">경기 결과 요약을 불러오는 중입니다…</p>
  }

  if (state.kind === 'unavailable') {
    /*
      🔴 문구를 "곧 생깁니다" 로 쓰지 않는다. 서버는 *아직 생성 전*과 *생성에 실패해 영원히
      없음*을 구분하지 않으므로(`model/types.ts`), 생긴다고 단정하면 오지 않을 것을 기다리는
      사람이 생긴다. "아직" 까지만 말한다.
    */
    return <PanelNotice>이 경기의 결과 요약이 아직 준비되지 않았습니다.</PanelNotice>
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

  return (
    <>
      {/*
        🔴 문단 그대로 쓴다. `summary` 는 구조가 없는 3~5문장 한 문단이라 나누거나 목록으로
        바꿀 근거가 없고, 손대면 AI 가 맞춘 양 팀 균형이 깨진다.

        **그래서 이 영역에 할 수 있는 일은 줄바꿈을 손보는 것뿐이다** (S15P21A503-655).
        문장에서 점수·기록을 뽑아 카드로 만드는 것은 위 규칙 위반이다 — 한쪽 팀 기록만
        커 보이게 만드는 길이다.

        🔴 **`break-keep`(`word-break: keep-all`) 이 이 문단의 핵심이다.** 브라우저는 한글을
        CJK 로 보고 **글자 사이 아무 데서나 줄을 바꾼다** — `손아섭 / 이 3안타`, `주자를 두 /
        고 득점하지` 처럼 단어가 두 동강 난다. `keep-all` 은 띄어쓰기에서만 끊게 한다.

        ⚠️ **폭을 고정하지 않는다.** `max-w-prose`(65ch)로 묶어 봤지만 창이 넓어져도 문단이
        안 따라와 화면 절반이 비었다. 화면 크기대로 흐르게 두고, 줄바꿈 품질은 위 `keep-all`
        로 잡는다.
      */}
      <p className="text-body break-keep whitespace-pre-line">{state.summary.summary}</p>
      <p className="mt-4 text-body-sm text-n-400">{formatGeneratedAt(state.summary.generatedAt)}</p>
    </>
  )
}

/**
 * 사전 정보와 같은 규칙으로 쓴다 — 나란히 놓이는 영역이라 표기가 다르면 어색하다.
 *
 * ⚠️ 이 값은 **요약을 만든 시각**이고 경기 종료 시각이 아니다. 생성이 다음 날 자정 워커라
 * 경기 종료와 몇 시간 벌어지는 것이 정상이다.
 */
function formatGeneratedAt(iso: string): string {
  const generated = new Date(iso)
  if (Number.isNaN(generated.getTime())) return '기준 시각을 알 수 없습니다.'

  const hours = Math.floor((Date.now() - generated.getTime()) / (1000 * 60 * 60))
  if (hours < 1) return '방금 기준'
  if (hours < 24) return `${hours}시간 전 기준`

  return `${Math.floor(hours / 24)}일 전 기준`
}
