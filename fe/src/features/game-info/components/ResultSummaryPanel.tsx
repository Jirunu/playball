import { useEffect, useState } from 'react'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { AuthGate } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import InfoPanel, { PanelLoginNotice, PanelNotice } from '@/features/game-info/components/InfoPanel'
import { toSummarySegments } from '@/features/game-info/lib/summaryHighlight'
import { teamAccentOf } from '@/features/game-info/lib/teamAccent'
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
 * 균형을 맞춰 쓴 문단이고, 프론트는 **그대로 렌더한다** — 자르거나 다시 쓰지 않는다.
 * 화면이 새로 만드는 표현(제목·부제)에도 예측·추천을 넣지 않는다.
 *
 * ⚠️ **팀 이름 자리에 구단색을 까는 것은 예외다** (S15P21A503-775). 원문을 바꾸지 않고
 * **양 팀을 같은 방식으로** 칠하므로 한쪽으로 기울지 않는다 — 판정과 한계는
 * `lib/summaryHighlight.ts` 와 아래 `SummaryText` 에 있다.
 */
export default function ResultSummaryPanel({
  eventId,
  startsCollapsed,
  awayTeam,
  homeTeam,
}: {
  eventId: string
  /** 이벤트 상태가 정한다 (S15P21A503-656) */
  startsCollapsed?: boolean
  /**
   * 축약 팀명. 요약 문단에서 **이 이름 자리에만** 색을 깐다 (S15P21A503-775).
   *
   * 응답(`ResultSummary`)에는 팀 정보가 없어서 상세 화면이 넘겨준다 — `event.game` 의 값이고,
   * 부르는 쪽이 `game === null` 을 이미 걸러 준다.
   */
  awayTeam: string
  homeTeam: string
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
        <ResultSummaryBody eventId={eventId} awayTeam={awayTeam} homeTeam={homeTeam} />
      </AuthGate>
    </InfoPanel>
  )
}

/** 🔴 조회는 여기서만 한다. `AuthGate` 가 인증된 방문자에게만 이 컴포넌트를 마운트한다. */
function ResultSummaryBody({
  eventId,
  awayTeam,
  homeTeam,
}: {
  eventId: string
  awayTeam: string
  homeTeam: string
}) {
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
      <PanelBody state={state} awayTeam={awayTeam} homeTeam={homeTeam} />
    </div>
  )
}

function PanelBody({
  state,
  awayTeam,
  homeTeam,
}: {
  state: PanelState
  awayTeam: string
  homeTeam: string
}) {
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

        **그래서 이 영역에 할 수 있는 일은 읽는 모양을 손보는 것뿐이다** (S15P21A503-655 ·
        -775). 문장에서 점수·기록을 뽑아 카드로 만드는 것은 위 규칙 위반이다 — 한쪽 팀
        기록만 커 보이게 만드는 길이다.

        🔴 **`break-keep`(`word-break: keep-all`) 이 이 문단의 핵심이다.** 브라우저는 한글을
        CJK 로 보고 **글자 사이 아무 데서나 줄을 바꾼다** — `손아섭 / 이 3안타`, `주자를 두 /
        고 득점하지` 처럼 단어가 두 동강 난다. `keep-all` 은 띄어쓰기에서만 끊게 한다.

        ## 폭을 제한한다 — `-655` 의 결정을 뒤집었다 (S15P21A503-775)

        전에 여기에 *"폭을 고정하지 않는다. `max-w-prose` 로 묶어 봤지만 화면 절반이 비었다"*
        고 적혀 있었다. **그 판단의 근거는 여백이었고, 줄 길이는 재 보지 않은 것으로 보인다.**

        재 보니 1280px 화면에서 **한 줄에 한글 81자**가 들어간다(문단 폭 1118px ÷ 한글 한 글자
        13.83px). 한글 본문 권장은 **35~45자**라 두 배다 — 줄 끝에서 다음 줄 첫 글자로 눈이
        돌아올 때 어느 줄이었는지 놓친다.

        `max-w-prose` 는 `65ch` 이고 `ch` 는 **숫자 `0` 의 폭**(9.53px)이라 한글에 그대로
        대응하지 않는다. 계산하면 `65 × 9.53 = 620px ÷ 13.83 = 한글 45자` — **권장 범위의
        위쪽 끝이라 읽기에는 맞는 값**이었다.

        여백 문제는 폭을 넓혀서가 아니라 **면과 좌우 대칭 여백**으로 푼다. 아래 참고.
      */}
      {/*
        🔴 **폭을 거는 것은 문단이 아니라 상자다.**

        문단에 걸고 상자를 카드 너비로 두면, 1280px 화면에서 **좌우로 249px 씩 빈 회색 면**이
        생긴다 — 상자가 제 내용보다 한참 커 보인다(실측). 상자가 글을 감싸게 두면 폭 제한이
        "잘린 문단" 이 아니라 **블록 하나**로 읽힌다.

        `max-w-2xl`(672px)에서 안쪽 여백을 빼면 글줄이 약 632px — 실측 한글 **46자**다.

        ## 🔴 좁은 화면에서는 카드 끝까지 펼친다 (`-mx-6` … `sm:mx-0`)

        상자 여백을 그대로 두면 **카드 여백(24px) 위에 상자 여백(20px)이 겹쳐** 글줄이 더
        좁아진다 — 375px 에서 한글 **18자**까지 떨어졌다(실측). 손보기 전 21자보다 나쁘다.
        읽기 좋게 하려던 변경이 정작 제일 좁은 화면을 답답하게 만든 것이다.

        그래서 좁은 화면에서는 **음수 마진으로 카드 좌우 끝까지 밀고**, 안쪽 여백을 카드와
        같은 값(`px-6`)으로 줘서 **글줄이 손보기 전과 같은 자리에 서게** 한다. 면만 배경처럼
        깔리고 글자는 움직이지 않는다.

        ⚠️ 그 폭에서는 `max-w-2xl` 이 걸리지 않는다 — 화면이 이미 더 좁다.
      */}
      <div className="-mx-6 bg-n-50 px-6 py-5 sm:mx-0 sm:max-w-2xl sm:rounded-md sm:px-5">
        <p className="text-body break-keep whitespace-pre-line">
          <SummaryText summary={state.summary.summary} awayTeam={awayTeam} homeTeam={homeTeam} />
        </p>
      </div>
      {/*
        생성 시각은 **상자 바깥**이다. 요약문이 면을 갖게 되면서 이 줄이 자연히 갈라졌다 —
        따로 선이나 장식을 더하지 않는다.
      */}
      <p className="mt-3 text-body-sm text-n-400">{formatGeneratedAt(state.summary.generatedAt)}</p>
    </>
  )
}

/**
 * 요약 문단 — **팀 이름 자리에만 구단색을 깐다** (S15P21A503-775).
 *
 * 🔴 **글자색이 아니라 배경이다.** 구단색을 글자에 쓰면 한화(`#FC4E00`)가 흰 배경 대비
 * **3.37:1** 로 본문 기준(4.5:1)에 미달한다 (`lib/teamColor.ts` 대비표). 배경으로 깔면
 * 글자는 기본색 그대로라 대비가 유지된다 — 저장소가 *"색은 면과 띠로만 쓰고 글자에는 안
 * 쓴다"* 로 지켜 온 규칙과 같다.
 *
 * 🔴 **원문은 한 글자도 바뀌지 않는다.** `toSummarySegments` 가 자르지 않고 *어디부터
 * 어디까지가 팀 이름인지*만 표시하고, 조각을 이으면 원래 문자열과 같다.
 *
 * ⚠️ **양 팀이 다 나올 때만 칠한다.** 한쪽만 칠하면 그 팀만 눈에 띄어 선별 편향이 된다 —
 * 판정은 `lib/summaryHighlight.ts` 에 있다.
 *
 * `<mark>` 를 쓴다. 보조기술이 *"강조된 부분"* 으로 읽어 주고, 색을 못 보는 사람에게도
 * 구조가 남는다.
 */
function SummaryText({
  summary,
  awayTeam,
  homeTeam,
}: {
  summary: string
  awayTeam: string
  homeTeam: string
}) {
  const segments = toSummarySegments(summary, awayTeam, homeTeam)

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.team === null) return <span key={index}>{segment.text}</span>

        const color = teamAccentOf(segment.team)
        return (
          <mark
            key={index}
            /*
              좌우 여백을 `px-0.5`(2px)로 좁게 둔다. `px-1`(4px)이면 375px 화면에서 네 군데가
              모여 **문단이 한 줄 늘었다**(실측 6줄 → 7줄). 색이 글자에 붙지 않을 만큼만 준다.

              `bg-transparent` 는 `<mark>` 의 **기본 노란 배경을 지우기 위한 것**이다 — 색을
              모르는 팀이면 아래 `style` 이 비어서 그 노랑이 그대로 나온다.
              `text-inherit` 도 같은 이유다 (`<mark>` 기본 글자색을 되돌린다).
            */
            className="rounded-sm bg-transparent px-0.5 text-inherit"
            style={color === undefined ? undefined : { backgroundColor: `${color}33` }}
          >
            {segment.text}
          </mark>
        )
      })}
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
