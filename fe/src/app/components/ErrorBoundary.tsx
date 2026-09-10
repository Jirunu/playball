import { Component, type ErrorInfo, type ReactNode } from 'react'

import { ROUTE_PATHS } from '@/app/routePaths'

/**
 * 렌더 중 던져진 예외를 여기서 멈춘다.
 *
 * React 는 잡히지 않은 렌더 예외에 **트리 전체를 언마운트한다.** 한 화면의 한 칸이 던지면
 * 앱 전부가 하얗게 되고, 같은 데이터가 다시 오므로 새로고침해도 회복되지 않는다.
 * `betting-events/lib/odds.ts` 가 스스로 `null` 을 돌려주며 피해 온 것이 이 상황이다.
 *
 * ⚠️ **클래스 컴포넌트여야 한다.** React 19 에도 함수형 error boundary 는 없다 —
 * `getDerivedStateFromError`(폴백으로 전환)와 `componentDidCatch`(어느 컴포넌트가 던졌는지)
 * 를 가진 클래스만 이 역할을 할 수 있다.
 *
 * 이것은 **두 겹 중 바깥쪽**이다. 안쪽은 각 포맷 함수의 방어다(S15P21A503-435).
 * 바깥쪽만으로는 화면이 통째로 폴백이 되므로, 값 하나를 못 읽는 정도는 안쪽에서 막는다.
 */

type Props = { children: ReactNode }

type State = {
  error: Error | null
  /** `componentDidCatch` 만 받을 수 있는 값. 개발 모드 상세에만 쓴다. */
  componentStack: string | null
}

const INITIAL_STATE: State = { error: null, componentStack: null }

export default class ErrorBoundary extends Component<Props, State> {
  state: State = INITIAL_STATE

  static getDerivedStateFromError(error: unknown): Partial<State> {
    // 던져진 값이 Error 라는 보장이 없다. 문자열도 객체도 던질 수 있다.
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  /*
    콘솔 출력은 하지 않는다. React 19 가 개발 모드에서 잡힌 예외를 이미 콘솔에 보고하고,
    이 저장소의 `src/` 에는 `console.*` 이 한 곳도 없다. 여기서는 그 대신 어느 컴포넌트가
    던졌는지(`componentStack`)만 챙겨 개발 모드 상세에 쓴다 —
    `getDerivedStateFromError` 는 이 값을 받지 못한다.
  */
  componentDidCatch(_error: unknown, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null })
  }

  private readonly handleRetry = (): void => {
    this.setState(INITIAL_STATE)
  }

  render(): ReactNode {
    const { error, componentStack } = this.state

    if (error === null) return this.props.children

    return (
      // 폴백이 헤더까지 대신한다. 캔버스는 App 이 이미 깔았으므로 콘텐츠 영역만 다시 만든다.
      <main className="mx-auto max-w-content px-4 py-6">
        <section className="space-y-4" role="alert">
          {/* NotFound 와 같은 구조다 — 분류 라벨은 신호(라임)가 아니라 보조 텍스트로 둔다. */}
          <p className="text-body-sm font-medium text-n-400">오류</p>
          <h1 className="text-h2">화면을 표시하지 못했습니다</h1>
          <p className="text-body text-n-400">
            일시적인 문제일 수 있습니다. 다시 시도해 주세요. 같은 화면에서 반복되면 잠시 후 다시
            접속해 주세요.
          </p>
          {/*
            탈출구가 두 개여야 한다 — 헤더까지 폴백에 덮여 있어 누를 곳이 여기밖에 없다.

            "다시 시도" 는 **일시적인 예외에만** 듣는다. 상태를 비우고 같은 화면을 다시 그리는데,
            원인이 서버가 준 값이면 같은 값이 다시 와서 곧바로 폴백으로 되돌아온다.
            그때를 위해 "처음으로" 를 함께 둔다.
          */}
          <div className="flex gap-2">
            <button
              className="rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              onClick={this.handleRetry}
              type="button"
            >
              다시 시도
            </button>
            {/*
              ⚠️ Link 가 아니라 **의도적으로 a 태그**다. 라우터로 이동하면 주소만 바뀌고
              이 바운더리의 error 상태는 그대로라 폴백이 계속 남는다. 전체 새로고침이
              이 자리에서는 버그가 아니라 유일하게 확실한 복구 수단이다.
            */}
            <a
              className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              href={ROUTE_PATHS.home}
            >
              처음으로
            </a>
          </div>
          {/*
            상세는 개발 모드에서만 연다. 스택에는 내부 파일 경로와 함수 이름이 그대로 실려
            있어 사용자 화면에 내보낼 값이 아니다.
          */}
          {import.meta.env.DEV ? (
            <details className="rounded-md border border-n-100 bg-n-25 p-3">
              <summary className="text-body-sm font-medium text-n-500">개발 모드 상세</summary>
              <pre className="mt-2 overflow-x-auto text-body-sm break-words whitespace-pre-wrap text-n-400">
                {error.stack ?? error.message}
                {componentStack}
              </pre>
            </details>
          ) : null}
        </section>
      </main>
    )
  }
}
