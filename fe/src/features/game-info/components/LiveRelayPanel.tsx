import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { isRetryableError } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import { relayPollIntervalMs } from '@/features/game-info/lib/relayPolling'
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
export default function LiveRelayPanel({ eventId }: { eventId: string }) {
  const { status } = useAuth()

  return (
    <section aria-labelledby="live-relay-title" className="mt-10">
      <h2 id="live-relay-title" className="text-h2">
        실시간 중계
      </h2>
      <p className="mt-1 text-body-sm text-n-400">
        중계사가 제공하는 경기 기록입니다. 승부 예측이나 추천을 제공하지 않습니다.
      </p>

      <div className="mt-4">
        {/*
          🔴 **로그인한 방문자에게만 조회한다.**

          상세 화면 자체는 공개인데 이 영역만 인증이다 — 3초 폴링이라 남용 표면이 가장 크고
          지금 레이트리밋 수단이 없어 공개로 열면 제한할 방법이 전혀 없는 채로 여는 것이 된다
          (컨트롤러 주석).

          🔴 **비로그인으로 한 번이라도 부르면 멀쩡한 방문자가 로그아웃된다.** 401 이
          `notifyUnauthorized()` 로 가서 그대로 세션 만료 신호가 되고(`client.ts`), 우회
          플래그는 S15P21A503-517 이 없앴다. 익명 재시도(`anonymousFallback`)도 답이 아니다 —
          토큰을 떼고 다시 물어도 401 이다.

          그래서 `if` 로 거르지 않고 **조회하는 컴포넌트를 아예 마운트하지 않는다.** 조건이
          컴포넌트 경계와 같으면 effect 가 존재조차 하지 않으므로, 나중에 조건 한 줄을 옮기다
          새어 나갈 여지가 없다.

          조회 중(`loading`)과 비로그인(`anonymous`)을 뭉치지 않는다. 뭉치면 로그인한
          사용자가 새로고침할 때마다 "로그인하세요" 가 잠깐 스쳐 지나간다.
        */}
        {status === 'loading' && (
          <p className="text-body text-n-400">로그인 상태를 확인하는 중입니다…</p>
        )}
        {status === 'anonymous' && <LoginNotice />}
        {status === 'authenticated' && <RelayFeed eventId={eventId} />}
      </div>
    </section>
  )
}

function LoginNotice() {
  return (
    <div className="rounded-lg bg-n-50 p-4">
      <p className="text-body text-n-500">실시간 중계는 로그인한 회원에게만 제공됩니다.</p>
      <Link
        to={ROUTE_PATHS.login}
        className="mt-2 inline-block rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy"
      >
        로그인하고 중계 보기
      </Link>
    </div>
  )
}

type FeedState =
  | { kind: 'loading' }
  | { kind: 'ready'; relay: GameRelay }
  /** 중계를 줄 수 없다. **영역을 통째로 접는다** — 오류 상자를 남기지 않는다. */
  | { kind: 'collapsed' }

/**
 * 폴링해서 그리는 부분.
 *
 * 마운트 조건이 곧 호출 조건이다 — 위 `LiveRelayPanel` 의 🔴 주석을 함께 읽는다.
 */
function RelayFeed({ eventId }: { eventId: string }) {
  const [state, setState] = useState<FeedState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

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

    /** 실패해도 화면에 그리던 값은 지우지 않는다. 아직 아무것도 없을 때만 영역을 접는다. */
    const collapseIfEmpty = () => {
      setState((previous) => (previous.kind === 'ready' ? previous : { kind: 'collapsed' }))
    }

    function poll() {
      void gameInfoAdapter.getRelay(eventId, controller.signal).then(
        (relay) => {
          if (controller.signal.aborted) return
          setState({ kind: 'ready', relay })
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
          collapseIfEmpty()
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
  }, [eventId])

  if (state.kind === 'loading') {
    return (
      <p aria-busy="true" className="text-body text-n-400">
        중계 정보를 불러오는 중입니다…
      </p>
    )
  }

  // 영역만 접는다. 상세 화면은 그대로 둔다 (완료 기준 3).
  if (state.kind === 'collapsed') return null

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
      <div className="rounded-lg bg-n-50 p-4">
        <p className="text-body-sm text-n-400">{STATUS_LABELS[relay.status]}</p>
        <div className="mt-2 flex items-start justify-center gap-10">
          <TeamScore name={relay.awayTeamName} score={relay.awayScore} side="원정" />
          <TeamScore name={relay.homeTeamName} score={relay.homeScore} side="홈" />
        </div>
        <p className="mt-3 text-center text-body-sm text-n-500">
          {inningLabel(relay)} · {countLabel(relay)} · {basesLabel(relay.bases)}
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

function TeamScore({ side, name, score }: { side: string; name: string; score: number }) {
  return (
    <p className="text-center">
      <span className="block text-body-sm text-n-400">{side}</span>
      <span className="block break-words text-body font-medium">{name}</span>
      <span className="block text-metric-md tabular-nums">{score}</span>
    </p>
  )
}

function InningLineTable({ relay }: { relay: GameRelay }) {
  const { away, home } = relay.inningLine
  // 경기 전에는 양쪽 다 빈 배열이다. 빈 표를 그리지 않는다.
  const columns = Math.max(away.length, home.length)
  if (columns === 0) return null

  return (
    <div className="mt-4 overflow-x-auto">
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

function RecentPlays({ plays }: { plays: string[] }) {
  if (plays.length === 0) {
    return <p className="mt-4 text-body-sm text-n-400">아직 중계가 시작되지 않았습니다.</p>
  }

  return (
    <div className="mt-6">
      <h3 className="text-h5">최근 플레이</h3>
      {/*
        서버가 **최신순**으로 준다. 뒤집지 않는다 — 순서를 화면에서 다시 정하면 중계사의
        중복 제거 기준과 어긋난다.
      */}
      <ol className="mt-2 space-y-1">
        {plays.map((play, index) => (
          <li className="break-words text-body" key={`${index}-${play}`}>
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
