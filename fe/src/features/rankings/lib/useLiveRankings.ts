import { useCallback, useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'

/**
 * 두 응답이 **같은 내용인가**.
 *
 * `JSON.stringify` 비교다. 순위표는 파서가 만든 평범한 객체·배열뿐이라(함수·`Date`·순환
 * 참조가 없다) 이걸로 충분하고, 도메인을 아는 비교 함수를 훅에 들이지 않아도 된다.
 *
 * 키 순서에 의존하지만, 양쪽 다 **같은 파서가 같은 순서로** 만든 객체라 어긋나지 않는다.
 */
function isSamePayload(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 랭킹을 **가만히 둬도 최신으로 바뀌게** 하는 훅.
 *
 * ## 🔴 화면을 **절대 비우지 않는다**
 *
 * 탭이 바뀌든 30초 주기가 돌든, 보이던 것은 새 값이 도착할 때까지 그대로 있다가 통째로
 * 교체된다. 중간에 로딩 화면이 끼면 보드가 언마운트돼 **페이지 높이가 무너지고, 브라우저가
 * `scrollTop` 을 깎아 스크롤이 최상단으로 튄다** — 깜빡임과 스크롤 튐이 같은 원인이다.
 *
 * 옛 데이터를 새 탭 기준으로 그리는 사고는 `view` 로 막는다 (아래 참고).
 *
 * ## 🔴 "불러오는 중" 을 내보내지 않는다
 *
 * 로딩 깃발이 있었는데, 그게 화면을 깜빡이게 만들었다. 갱신은 보통 수십 ms 만에 끝난다 —
 * 깃발이 켜졌다 꺼지는 **그 찰나가 곧 깜빡임**이다. 30초마다 한 번씩 이유 없이 눈이 끌린다.
 *
 * 게다가 알릴 것도 없다. 화면은 한 번도 비지 않으니 사용자는 기다리고 있지 않다. 갱신이
 * 늦거나 실패하면 **`asOf` 시계가 안 움직이는 것으로 이미 드러난다** — 시계가 표시기다.
 *
 * ## 안 보이는 탭에서는 쉰다
 *
 * `document.visibilityState` 가 `hidden` 이면 타이머를 멈추고, 돌아오면 **즉시 한 번**
 * 불러온 뒤 주기를 다시 시작한다. 다른 탭에 두고 온 창이 밤새 서버를 두드리지 않게 하고,
 * 돌아왔을 때 옛 순위를 보지 않게 한다.
 *
 * ## 🔴 주기와 서버 캐시 수명의 관계
 *
 * 서버 스냅샷은 `rankings.service.ts` 의 `CACHE_TTL_MS`(20초) 동안 산다. **이 주기(30초)가
 * 그보다 길어야 한다** — 매 요청이 캐시 미스가 되어 늘 새 `asOf` 를 받는다.
 *
 * 한때 반대였다. 서버 수명이 60초, 이 주기가 30초여서 **두 번에 한 번은 캐시 히트**라
 * `asOf` 가 그대로 왔고, 화면의 *"자동 갱신 · N초 전"* 배지가 절반의 주기 동안 안 움직였다.
 * 사용자에게는 *"타이머가 계속 올라가기만 한다"* 로 보였다 (S15P21A503-856).
 *
 * ⚠️ **한쪽만 바꾸면 그 증상이 조용히 되살아난다.** 두 값이 서로 다른 패키지에 있어 타입으로
 * 묶을 수 없다 — 이 주석과 `CACHE_TTL_MS` 쪽 주석이 유일한 방어다. 주기를 늘리려면 서버
 * 수명도 함께 올려 `CACHE_TTL_MS < intervalMs` 를 지킨다.
 *
 * @param key 탭 식별자. 바뀌면 다시 불러온다 (보이던 것은 남겨 둔 채로)
 * @param view 데이터에 붙일 조건 딱지. 화면은 이것으로 그린다
 * @param load 실제 조회. `AbortSignal` 을 받아야 한다
 * @param intervalMs 주기 (기본 30초)
 */
export function useLiveRankings<T, V>({
  key,
  view,
  load,
  intervalMs = 30_000,
}: {
  /** 무엇을 불러올지. 바뀌면 다시 불러온다 */
  key: string
  /**
   * 이 요청이 그릴 **화면의 조건**(지표·기간 등). 데이터와 함께 보관했다가 그대로 돌려준다.
   *
   * ## 🔴 이것이 깜빡임과 스크롤 튐을 없애는 열쇠다
   *
   * 탭이 바뀔 때 데이터를 비우면 보드가 언마운트돼 페이지 높이가 2000px 대에서 600px 대로
   * 무너진다. 그러면 브라우저가 `scrollTop` 을 새 최대값으로 깎아 버려 **내용이 돌아와도
   * 이미 최상단에 올라가 있다.** 깜빡임과 스크롤 튐이 같은 원인이다.
   *
   * 그래서 **아무것도 비우지 않는다.** 대신 데이터에 "이건 어느 조건의 것인가" 를 붙여
   * 돌려주고, 화면은 **지금 탭이 아니라 받은 `view` 대로** 그린다. 새 값이 도착하면 그때
   * 통째로 교체된다 — 중간에 빈 화면이 끼지 않으므로 높이가 유지된다.
   *
   * 개인 ↔ 구단처럼 행 모양이 아예 다른 전환도 이 방식이면 안전하다. 옛 데이터를 새 탭의
   * 기준으로 그리는 일이 없기 때문이다.
   */
  view: V
  load: (signal: AbortSignal) => Promise<T>
  intervalMs?: number
}): {
  data: T | null
  /** `data` 가 속한 조건. **화면은 이것으로 그린다** (지금 탭이 아니라) */
  view: V | null
  error: ErrorView | null
  /** 오류 화면의 다시 시도 */
  retry: () => void
} {
  const [state, setState] = useState<{
    view: V | null
    data: T | null
    error: ErrorView | null
  }>({ view: null, data: null, error: null })
  const [retryCount, setRetryCount] = useState(0)

  const retry = useCallback(() => setRetryCount((count) => count + 1), [])

  /*
    🔴 **`load` 는 호출부에서 `useCallback` 으로 안정화돼 있어야 한다.** 매 렌더 새 함수가
    들어오면 이 effect 가 렌더마다 다시 걸려 타이머가 계속 재시작된다 — 자동 갱신이
    영영 안 도는 것처럼 보인다. ref 로 우회할 수도 있지만, 의존성을 정직하게 적고
    호출부에서 안정화하는 편이 읽는 사람에게 규칙이 드러난다.
  */
  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    let inFlight: AbortController | null = null

    const run = () => {
      inFlight?.abort()

      const controller = new AbortController()
      inFlight = controller

      load(controller.signal)
        .then((data) => {
          if (cancelled || controller.signal.aborted) return

          setState((prev) => {
            /*
              🔴 **달라진 게 없으면 상태를 그대로 돌려준다.** React 는 갱신 함수가 이전
              객체를 그대로 반환하면 리렌더를 건너뛴다.

              그냥 `setState({...})` 로 덮으면 **내용이 한 글자도 안 바뀌어도** 30초마다
              표 전체가 다시 그려진다. 화면상 결과는 같지만 순위표는 행이 많고, 매번
              `useRankMotion` 이 모든 행의 위치를 다시 재느라 강제 리플로가 일어난다.

              ⚠️ **지금 이 최적화는 사실상 안 걸린다.** 서버 캐시 수명(20초)이 이 주기(30초)
              보다 짧아 매 응답의 `asOf` 가 달라지기 때문이다 — 행이 하나도 안 바뀌어도
              봉투가 달라 새 상태가 된다. 한때는 *"두 번에 한 번은 `asOf` 까지 똑같은
              응답"* 이라 절반을 걸러 냈는데, 그 조합이 배지를 멈춰 세워 바꿨다
              (S15P21A503-856).

              **그래도 지우지 않는다.** 동작은 옳고, 주기·수명을 다시 조정하면 되살아난다.
              `JSON.stringify` 비용은 20~100행 배열에 분당 2회라 무시할 수준이다.
            */
            if (prev.error === null && prev.view === view && isSamePayload(prev.data, data)) {
              return prev
            }
            return { view, data, error: null }
          })
        })
        .catch((cause: unknown) => {
          if (cancelled || controller.signal.aborted) return

          setState((prev) => ({
            /*
              🔴 **실패했다고 보고 있던 순위를 지우지 않는다.** 잠깐 끊긴 것뿐인데 표가
              통째로 오류 화면이 되면, 가만히 두라고 만든 기능이 오히려 방해가 된다.

              ## 🔴 "첫 로드" 를 호출자가 알려 주게 하면 안 된다

              전에는 `run(isFirst)` 로 받아 `isFirst` 면 비웠다. 그런데 이 effect 는 탭·기간·
              크기가 바뀔 때마다 **다시 걸리고 그때마다 `run(true)`** 였다 — "앱의 첫 로드"
              가 아니라 "구독의 첫 호출" 이었던 셈이다. 그래서 오프라인에서 `더 보기` 를
              누르면 **멀쩡히 보이던 20행과 시상대가 통째로 사라졌다.** 실측으로 확인했다.

              판단 재료는 호출자가 아니라 **상태 자신**이 갖고 있다. 보여 줄 것이 아직
              없으면(`prev.data === null`) 어차피 오류 화면이고, 있으면 남긴다. 분기를 지우는
              것이 곧 고침이다.

              데이터를 남길 때는 그 데이터가 속한 `view` 도 함께 남는다 — 안 그러면 옛 행을
              새 탭 기준으로 그리게 된다.
            */
            ...prev,
            error: toErrorView(cause, '랭킹을 불러오지 못했습니다.'),
          }))
        })
    }

    const start = () => {
      window.clearInterval(timer)
      timer = window.setInterval(run, intervalMs)
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        window.clearInterval(timer)
        return
      }
      // 돌아오자마자 한 번 — 다음 주기까지 옛 순위를 보고 있지 않게 한다.
      run()
      start()
    }

    /*
      🔴 **여기서 상태를 비우지 않는다.** effect 안의 `setState` 는 렌더를 한 번 더 돌리고
      (`react(set-state-in-effect)`), 무엇보다 비우면 안 된다 — 보드가 언마운트되는 순간
      스크롤이 튄다. 옛 값은 `view` 딱지를 달고 그대로 남아 있다가 새 값에 통째로 밀린다.
    */
    run()
    start()
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      cancelled = true
      inFlight?.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [key, view, load, intervalMs, retryCount])

  /*
    🔴 **아무것도 걸러 내지 않고, 상태 깃발도 세우지 않는다.**

    전에는 탭이 바뀌면 옛 데이터를 `null` 로 가렸는데, 그때마다 보드가 언마운트돼
    화면이 깜빡이고 스크롤이 최상단으로 튀었다. 지금은 있는 그대로 넘기고, 그것이 어느
    조건의 값인지(`view`)를 함께 준다 — **화면이 그 조건대로 그리면 섞일 일이 없다.**
  */
  return {
    data: state.data,
    view: state.view,
    error: state.error,
    retry,
  }
}
