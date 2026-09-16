import { useCallback, useEffect, useState } from 'react'

import { isRetryableError } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { AuthGate } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import InfoPanel, { PanelLoginNotice } from '@/features/game-info/components/InfoPanel'
import { relayPollIntervalMs } from '@/features/game-info/lib/relayPolling'
import { teamAccentOf, teamLogoOf } from '@/features/game-info/lib/teamAccent'
import type { GameRelay, RelayBases, RelayGameStatus } from '@/features/game-info/model/relayTypes'

/**
 * 실시간 중계 영역 (S15P21A503-581).
 *
 * **스스로 조회하고 자기 영역의 실패만 처리한다.** 상세 화면이 중계 때문에 통째로 죽으면 안
 * 되므로 상위에서 데이터를 내려받지 않는다 (사전 정보와 같은 이유).
 *
 * 🔴 **승패 예측·확률·추천 문구를 넣지 않는다** (`ai/CLAUDE.md`). 응답에 네이버가 계산한
 * 승리 확률(`winRate`)이 실려 오지만 **타입에서부터 걷어냈다** — 이유는
 * `model/relayTypes.ts` 의 `GameRelay` 주석에 있다. 여기 있는 것은 전부 지금 경기장에서
 * 벌어지고 있는 사실이다.
 */
export default function LiveRelayPanel({
  eventId,
  startsCollapsed,
}: {
  eventId: string
  /** 이벤트 상태가 정한다 (S15P21A503-656) */
  startsCollapsed?: boolean
}) {
  /*
    🔴 **`key` 로 경기마다 새로 만든다** (S15P21A503-655). 아래 껍데기가 "접힘" 을 상태로
    들고 있어서, 다른 경기로 옮겼는데 그 상태가 남아 있으면 **중계가 있는 경기에서 영역이
    안 보인다.** 효과 안에서 되돌리면 렌더가 한 번 더 돌고 oxlint 의
    `react/set-state-in-effect` 에 걸린다.
  */
  return <RelayPanelShell key={eventId} eventId={eventId} startsCollapsed={startsCollapsed} />
}

/**
 * 껍데기 — 카드 · 제목 · 인증 판정.
 *
 * 🔴 **중계를 줄 수 없으면 영역을 통째로 접는다.** 제목과 부제만 남은 **빈 카드**를 두지
 * 않는다 — 카드 면이 생기면서(`-655`) 그 빈 껍데기가 눈에 띄게 됐다. 접는 **판단** 자체는
 * 원래 있던 규칙이고(`RelayFeed` 의 `onUnavailable`), 카드가 없던 때는 본문만 비우면 됐다.
 */
function RelayPanelShell({
  eventId,
  startsCollapsed,
}: {
  eventId: string
  startsCollapsed?: boolean
}) {
  const [collapsed, setCollapsed] = useState(false)
  /** 폴링 효과가 이 함수를 의존성으로 들고 있다. **매 렌더 새로 만들면 폴링이 다시 시작된다.** */
  const collapse = useCallback(() => setCollapsed(true), [])

  if (collapsed) return null

  return (
    <InfoPanel
      id="live-relay-title"
      title="실시간 중계"
      note="중계사가 제공하는 경기 기록입니다. 승부 예측이나 추천을 제공하지 않습니다."
      startsCollapsed={startsCollapsed}
    >
      {/*
          🔴 **로그인한 방문자에게만 조회한다.**

          상세 화면 자체는 공개인데 이 영역만 인증이다 — 3초 폴링이라 남용 표면이 가장 크고
          지금 레이트리밋 수단이 없어 공개로 열면 제한할 방법이 전혀 없는 채로 여는 것이 된다
          (컨트롤러 주석).

          🔴 **비로그인으로 한 번이라도 부르면 멀쩡한 방문자가 로그아웃된다.** 401 이
          `notifyUnauthorized()` 로 가서 그대로 세션 만료 신호가 되고(`client.ts`), 우회
          플래그는 S15P21A503-517 이 없앴다. 익명 재시도(`anonymousFallback`)도 답이 아니다 —
          토큰을 떼고 다시 물어도 401 이다.

          판정은 `AuthGate` 가 한다 (S15P21A503-602). **`if` 로 거르지 않고 조회하는
          컴포넌트를 아예 마운트하지 않는 것**, 조회 중(`loading`)과 비로그인(`anonymous`)을
          뭉치지 않는 것 — 두 이유는 그 파일 주석에 있다. 여기는 원래 같은 판정을 인라인으로
          들고 있었고, 사후 요약(-582)이 세 번째가 될 것이라 공용으로 옮겼다.
        */}
      <AuthGate
        anonymous={<PanelLoginNotice subject="실시간 중계" linkLabel="로그인하고 중계 보기" />}
        loading={<p className="text-body text-n-400">로그인 상태를 확인하는 중입니다…</p>}
      >
        <RelayFeed eventId={eventId} onUnavailable={collapse} />
      </AuthGate>
    </InfoPanel>
  )
}

type FeedState = { kind: 'loading' } | { kind: 'ready'; relay: GameRelay }

/**
 * 폴링해서 그리는 부분.
 *
 * 마운트 조건이 곧 호출 조건이다 — 위 `LiveRelayPanel` 의 🔴 주석을 함께 읽는다.
 */
function RelayFeed({ eventId, onUnavailable }: { eventId: string; onUnavailable: () => void }) {
  const [state, setState] = useState<FeedState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    /** 한 번이라도 중계를 받았는지. 받은 뒤의 실패는 영역을 접지 않는다 (아래 주석). */
    let hasRelay = false

    /*
      마지막으로 확인한 경기 상태. **다음 폴까지의 간격을 정하는 유일한 근거**다.

      state 를 읽지 않고 따로 들고 있는 이유는, 조회가 실패하면 상태를 새로 알 수 없어서
      **직전 값으로 계속 돌아야** 하기 때문이다. 첫 응답 전에는 `null` 이다.
    */
    let lastStatus: RelayGameStatus | null = null

    /**
     * 다음 폴을 건다. **간격이 바뀌면 자연히 새 간격으로 걸린다** — 매 틱마다 다시 계산한다.
     *
     * 🔴 `null` 이면 **더 걸지 않는다.** `RESULT`·`CANCEL` 에서 멈추지 않으면 끝난 경기를
     * 영원히 3초마다 부른다 (`lib/relayPolling.ts`).
     */
    const scheduleNext = () => {
      const intervalMs = relayPollIntervalMs(lastStatus)
      if (intervalMs === null) return
      timer = setTimeout(poll, intervalMs)
    }

    function poll() {
      void gameInfoAdapter.getRelay(eventId, controller.signal).then(
        (relay) => {
          if (controller.signal.aborted) return
          setState({ kind: 'ready', relay })
          hasRelay = true
          lastStatus = relay.status
          scheduleNext()
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return

          /*
            재시도할 수 있는 실패(502 `RELAY_UPSTREAM_FAILED` · 네트워크 끊김)는 **다음 틱이
            다시 묻는다.** 이미 그리고 있던 값이 있으면 그대로 두고 조용히 넘긴다 — 잠깐의
            끊김에 스코어보드를 지우면 "중계가 끝났다" 처럼 보인다.

            재시도해도 답이 같은 실패(404 `RELAY_NOT_AVAILABLE` · 404 `NOT_FOUND` · 그 밖의
            4xx)는 **폴링을 멈춘다.** 경기 연결이 없거나 네이버에서 찾지 못한 것이라 30초마다
            다시 물어도 같은 404 가 온다.

            401 은 여기까지 오지 않는다 — `client.ts` 가 세션을 내리고 `status` 가
            `anonymous` 로 바뀌면서 이 컴포넌트가 언마운트된다(아래 cleanup 이 멈춘다).
          */
          // 실패해도 화면에 그리던 값은 지우지 않는다. 아직 아무것도 못 받았을 때만 접는다.
          if (!hasRelay) onUnavailable()
          if (isRetryableError(cause)) scheduleNext()
        },
      )
    }

    // 첫 폴은 즉시 한다. 응답을 받기 전에는 `status` 를 모르고, 그것 없이는 간격을 정할 수 없다.
    poll()

    /*
      🔴 **화면을 떠나면 반드시 멈춘다.** 걸어 둔 타이머를 지우고 진행 중인 요청도 끊는다.
      둘 중 하나만 하면, 이탈 직후 도착한 응답이 `scheduleNext()` 를 불러 **아무도 보지 않는
      화면을 위한 폴링이 그대로 남는다.**
    */
    return () => {
      controller.abort()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [eventId, onUnavailable])

  if (state.kind === 'loading') {
    return (
      <p aria-busy="true" className="text-body text-n-400">
        중계 정보를 불러오는 중입니다…
      </p>
    )
  }

  // 접는 판단은 껍데기가 한다 (`onUnavailable`) — 영역만 접고 상세 화면은 그대로 둔다
  // (완료 기준 3).
  return <RelayBody relay={state.relay} />
}

/*
  ⚠️ **이 아래에 `aria-live` 를 걸지 않는다.**

  진행 중이면 3초마다 다시 그려지는 영역이라, live region 으로 만들면 보조기술이 스코어보드와
  최근 플레이 전체를 3초마다 읽는다. 사용자가 화면의 다른 곳을 읽을 수 없게 된다.
*/
function RelayBody({ relay }: { relay: GameRelay }) {
  return (
    <>
      {/*
        🔴 **점수가 이 영역의 주인공이다** (S15P21A503-655). 사람이 중계에서 찾는 값은
        점수 하나라서 40px 구단색으로 세웠다. `-653` 이 "이 화면의 가장 큰 숫자는
        배당(32px)" 이라고 적었는데 그것을 뒤집은 것이다 — 두 숫자는 다른 카드에서 다른
        질문에 답한다(배당은 *얼마를 받나*, 점수는 *지금 이기고 있나*).

        면(`bg-n-50`)을 뺐다. 영역 전체가 카드가 되면서 **면 안의 면**이 됐다.
      */}
      <div>
        <p className="text-center text-body-sm text-n-400">
          {STATUS_LABELS[relay.status]} · {inningLabel(relay)}
        </p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-6 sm:gap-10">
          <TeamScore align="left" name={relay.awayTeamName} score={relay.awayScore} side="원정" />
          <TeamScore align="right" name={relay.homeTeamName} score={relay.homeScore} side="홈" />
        </div>
        <p className="mt-3 text-center text-body-sm text-n-500">
          {countLabel(relay)} · {basesLabel(relay.bases)}
        </p>
      </div>

      <InningLineTable relay={relay} />
      <RecentPlays plays={relay.recentPlays} />
      <GameFacts relay={relay} />

      <p className="mt-4 text-body-sm text-n-400">
        <time dateTime={relay.fetchedAt}>{formatDateTime(relay.fetchedAt)}</time> 기준
      </p>
    </>
  )
}

/**
 * 팀 하나의 점수 — 엠블럼 · 원정/홈 · 팀 이름 · 점수.
 *
 * 점수에 구단색을 입힌다. **색을 모르면 기본 글자색으로 둔다** — 지어내지 않는다.
 * 한화(`#FC4E00`)는 흰 배경 대비가 3.37 로 본문 기준(4.5:1)에 미달이지만, 40px 굵은 글씨는
 * WCAG large text(3:1)에 해당해 이 자리에서는 통과한다 (`lib/teamColor.ts` 대비표).
 *
 * 🔴 **엠블럼은 바깥쪽이다** (S15P21A503-655) — 원정은 점수 왼쪽, 홈은 점수 오른쪽. 두 팀이
 * 가운데 모여 있어 양 끝이 비어 있었고, 그 자리를 로고가 채우면서 **어느 쪽이 어느 팀인지가
 * 글자를 읽기 전에 보인다.** `alt` 는 비운다 — 팀 이름이 바로 옆에 글자로 있다.
 */
function TeamScore({
  side,
  name,
  score,
  align,
}: {
  side: string
  name: string
  score: number
  align: 'left' | 'right'
}) {
  const color = teamAccentOf(name)
  const logo = teamLogoOf(name)

  return (
    <div
      className={`flex items-center gap-3 sm:gap-5 ${align === 'left' ? '' : 'flex-row-reverse'}`}
    >
      {logo === undefined ? null : (
        <img alt="" src={logo} className="h-14 w-14 shrink-0 object-contain sm:h-20 sm:w-20" />
      )}
      <p className="text-center">
        <span className="block text-body-sm text-n-400">{side}</span>
        <span className="block break-keep text-body font-medium">{name}</span>
        <span
          className="block text-metric-xl tabular-nums"
          style={color === undefined ? undefined : { color }}
        >
          {score}
        </span>
      </p>
    </div>
  )
}

function InningLineTable({ relay }: { relay: GameRelay }) {
  const { away, home } = relay.inningLine
  // 경기 전에는 양쪽 다 빈 배열이다. 빈 표를 그리지 않는다.
  const columns = Math.max(away.length, home.length)
  if (columns === 0) return null

  return (
    // 점수와 기록 사이에 선을 둔다 — 점수가 주인공이 되면서 그 아래가 부록으로 읽혀야 한다.
    <div className="mt-6 overflow-x-auto border-t border-n-100 pt-4">
      <table className="w-full border-collapse text-body-sm">
        <caption className="sr-only">이닝별 득점</caption>
        <thead>
          <tr className="border-b border-n-200">
            <th className="py-2 text-left font-medium text-n-400" scope="col">
              팀
            </th>
            {Array.from({ length: columns }, (_, index) => (
              <th className="py-2 text-center font-medium text-n-400" key={index} scope="col">
                {index + 1}
              </th>
            ))}
            {/* 득점 합계. 이닝 칸을 더하지 않고 스코어보드와 같은 값을 쓴다 — 더하면
                아직 치르지 않은 `-` 칸을 어떻게 셀지부터 정해야 한다. */}
            <th className="py-2 text-center font-medium text-n-400" scope="col">
              R
            </th>
          </tr>
        </thead>
        <tbody>
          <InningLineRow
            columns={columns}
            line={away}
            team={relay.awayTeamName}
            total={relay.awayScore}
          />
          <InningLineRow
            columns={columns}
            line={home}
            team={relay.homeTeamName}
            total={relay.homeScore}
          />
        </tbody>
      </table>
    </div>
  )
}

function InningLineRow({
  team,
  line,
  columns,
  total,
}: {
  team: string
  line: string[]
  columns: number
  total: number
}) {
  return (
    <tr className="border-b border-n-100">
      <th className="py-2 text-left font-medium" scope="row">
        {team}
      </th>
      {Array.from({ length: columns }, (_, index) => (
        <td className="py-2 text-center tabular-nums" key={index}>
          {/* 양 팀의 칸 수가 같은 것이 계약이지만, 어긋나도 열이 밀리지 않게 채운다. */}
          {line[index] ?? '-'}
        </td>
      ))}
      <td className="py-2 text-center font-medium tabular-nums">{total}</td>
    </tr>
  )
}

/**
 * 최근 플레이 (S15P21A503-655 가 읽기 쉽게 손봤다).
 *
 * 🔴 **문장을 쪼개지 않는다.** `7회초 1사 1·3루, 최정 좌전 안타로…` 를 쉼표에서 잘라
 * *상황* 과 *내용* 으로 나누면 훨씬 표처럼 보이겠지만, 계약이 보장하는 것은
 * **"최신순 · 최대 30줄의 문자열"** 뿐이다(`model/relayTypes.ts`). 중계사가 표기를 바꾸면
 * 조용히 깨지고, 그때 화면에는 반쪽짜리 문장이 남는다. 사전 정보 표에서 문자열을 파싱하지
 * 않기로 한 것과 같은 판단이다.
 *
 * 그래서 **구조로만** 읽기를 돕는다.
 *
 * - **줄마다 구분선** — 다섯 문장이 같은 무게로 붙어 있어서 어디서 한 줄이 끝나는지
 *   눈으로 못 찾았다. 특히 한 플레이가 두 줄로 접히면 **다음 플레이인지 이어지는 말인지**
 *   구분이 안 된다. 위 이닝 표와 같은 선(`n-100`)을 써서 언어를 맞춘다
 * - **행 높이를 넓힌다** (`space-y-1` 4px → `py-2.5`)
 * - **`최신순` 을 적는다** — 이닝이 거꾸로 내려가는 것을 눈치채야만 알 수 있던 사실이다
 */
function RecentPlays({ plays }: { plays: string[] }) {
  if (plays.length === 0) {
    return <p className="mt-4 text-body-sm text-n-400">아직 중계가 시작되지 않았습니다.</p>
  }

  return (
    <div className="mt-6">
      <div className="flex items-baseline gap-2">
        <h3 className="text-h5">최근 플레이</h3>
        <span className="text-body-sm text-n-400">최신순</span>
      </div>
      {/*
        서버가 **최신순**으로 준다. 뒤집지 않는다 — 순서를 화면에서 다시 정하면 중계사의
        중복 제거 기준과 어긋난다.
      */}
      <ol className="mt-2 divide-y divide-n-100 border-t border-n-100">
        {plays.map((play, index) => (
          <li className="break-keep py-2.5 text-body" key={`${index}-${play}`}>
            {play}
          </li>
        ))}
      </ol>
    </div>
  )
}

/**
 * 구장·날씨·중계 채널.
 *
 * 셋 다 **단건 보강 조회가 실패하면 `null`** 이다. 없는 칸은 그리지 않는다 — "미정" 이 아니라
 * "아직 모른다" 라서 문구로 채우면 없는 사실을 지어내는 것이 된다.
 */
function GameFacts({ relay }: { relay: GameRelay }) {
  const facts: { label: string; value: string }[] = []
  if (relay.stadium !== null) facts.push({ label: '구장', value: relay.stadium })
  if (relay.weather !== null) facts.push({ label: '날씨', value: relay.weather })
  if (relay.broadChannel !== null) facts.push({ label: '중계', value: relay.broadChannel })

  if (facts.length === 0) return null

  return (
    <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-2 text-body-sm">
      {facts.map((fact) => (
        <div className="flex gap-2" key={fact.label}>
          <dt className="text-n-400">{fact.label}</dt>
          <dd className="break-words font-medium">{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * 상태 문구.
 *
 * `BEFORE` 를 적어 주지 않으면 경기 전 응답(`1회초 · 0볼 0스트라이크 0아웃`)이 **멈춘 생중계**
 * 처럼 읽힌다 — 값은 정상인데 화면이 거짓말을 하는 셈이 된다.
 *
 * `SUSPENDED` 는 "취소" 가 아니라 **중단 시점을 보존한 채 나중에 이어서 하는 것**이다.
 * "종료" 로 적으면 사용자가 재개를 기다리지 않는다 (`lib/relayPolling.ts` 가 같은 이유로
 * 폴링을 멈추지 않고 5분으로 늦춘다).
 */
const STATUS_LABELS: Record<RelayGameStatus, string> = {
  READY: '경기 전',
  BEFORE: '경기 전',
  STARTED: '진행 중',
  SUSPENDED: '일시 중단 (재개 예정)',
  RESULT: '경기 종료',
  CANCEL: '경기 취소',
}

function inningLabel(relay: GameRelay): string {
  return `${relay.inning}회${relay.topBottom === 'top' ? '초' : '말'}`
}

function countLabel(relay: GameRelay): string {
  return `${relay.ball}볼 ${relay.strike}스트라이크 ${relay.out}아웃`
}

function basesLabel(bases: RelayBases): string {
  const runners: string[] = []
  if (bases.first) runners.push('1')
  if (bases.second) runners.push('2')
  if (bases.third) runners.push('3')

  if (runners.length === 0) return '주자 없음'
  if (runners.length === 3) return '만루'
  return `주자 ${runners.join('·')}루`
}
