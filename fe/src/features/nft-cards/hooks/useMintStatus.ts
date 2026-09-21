import { useCallback, useEffect, useState } from 'react'

import { isRetryableError, toErrorView, type ErrorView } from '@/app/api/errorView'
import { nftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapter'
import { STATUS_POLL_INTERVAL_MS, type NftMint } from '@/features/nft-cards/model/types'

export type MintStatusState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView; retryable: boolean }
  | { kind: 'ready'; mint: NftMint }

/**
 * 내 발행 상태를 읽고, 움직이는 동안 폴링한다.
 *
 * **화면 둘이 같은 값을 읽는다** — 업로드 화면(S15P21A503-766)의 *"이미 발행했는가"* 와
 * 결정 화면(S15P21A503-767)의 *"민팅이 끝났는가"*. `-766` 이 페이지 안에 두고 *"두 번째
 * 사용처가 생기면 뺀다"* 고 적어 뒀고, 지금이 그 시점이다.
 *
 * ## 폴링을 켜는 쪽이 정한다
 *
 * `pollWhile` 에 담긴 상태일 때만 다시 묻는다. 화면마다 기다리는 것이 달라서다 —
 * 업로드 화면은 `GENERATING`(생성이 끝나기를), 결정 화면은 `MINTING`(전송이 끝나기를)
 * 기다린다. 훅이 목록을 정하면 한쪽에 필요 없는 요청이 나간다.
 *
 * ⚠️ **`pollWhile` 은 참조가 안정적이어야 한다.** effect 의존성에 들어가므로 인라인
 * 배열(`['MINTING']`)을 넘기면 매 렌더마다 새 참조가 되어 폴링이 계속 다시 구독된다.
 * 호출부는 모듈 상수로 둔다.
 *
 * ## 주기도 화면이 정한다
 *
 * 기다리는 것의 성격이 달라서다. 생성(`GENERATING`)은 수십 초지만, 체인 확정
 * (`MINTING`)은 **분 단위일 수 있다** — 인덱서가 `finalized` 아래만 읽는데
 * (S15P21A503-757 · -509) Amoy 에서 그 태그가 언제 오는지 실측된 적이 없다. 태그를 주지
 * 않는 노드면 64블록 폴백이라 2분쯤 걸린다. 그 구간을 5초로 두드리면 24회가 넘는다.
 *
 * @param userId 조회 대상 (본인)
 * @param pollWhile 이 상태들에 있는 동안 폴링한다 (모듈 상수여야 한다)
 * @param intervalMs 폴링 간격. 기본값은 AI 계약의 GPU 폴링 주기(5초)와 같다
 */
export function useMintStatus(
  userId: string,
  pollWhile: readonly NftMint['status'][],
  intervalMs: number = STATUS_POLL_INTERVAL_MS,
): {
  state: MintStatusState
  /** 서버를 다시 읽는다. 실패 후 재시도와, 화면이 상태를 바꾼 직후에 쓴다. */
  reload: () => void
  /** 방금 받은 값을 밀어 넣는다. 쓰기 응답이 최신 상태를 줄 때 한 왕복을 아낀다. */
  apply: (mint: NftMint) => void
} {
  const [state, setState] = useState<MintStatusState>({ kind: 'loading' })
  // 재시도 트리거. 같은 값으로 setState 하면 effect 가 다시 돌지 않는다.
  const [reloadKey, setReloadKey] = useState(0)

  const status = state.kind === 'ready' ? state.mint.status : null
  // 배열 리터럴을 그대로 의존성에 넣으면 매 렌더마다 새 참조라 effect 가 끝없이 돈다.
  // 내용으로 좁혀서 본다.
  const shouldPoll = status !== null && pollWhile.includes(status)

  const reload = useCallback(() => setReloadKey((key) => key + 1), [])
  const apply = useCallback((mint: NftMint) => setState({ kind: 'ready', mint }), [])

  /* ① 진입 시 한 번 (+ 재시도). */
  useEffect(() => {
    const controller = new AbortController()

    void nftMintsAdapter.getStatus(userId, controller.signal).then(
      (mint) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', mint })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({
          kind: 'error',
          error: toErrorView(cause, '발행 상태를 불러오지 못했어요.'),
          retryable: isRetryableError(cause),
        })
      },
    )

    return () => controller.abort()
  }, [userId, reloadKey])

  /*
    ② 기다리는 상태일 때만 폴링한다. 의존성이 `shouldPoll` 이라 쓰기 직후에도 **저절로**
    켜진다 — 호출부가 타이머를 챙기지 않는다.

    🔴 `setInterval` 이 아니라 **끝나면 다음을 잡는 setTimeout 사슬**이다. 응답이 폴링
    간격보다 느릴 때 interval 은 요청을 겹쳐 쌓지만 사슬은 그럴 수 없다.

    폴링 실패는 오류 화면으로 떨어뜨리지 않고 다음 차례로 넘긴다 — 한 번 실패한 것과
    화면을 못 그리는 것은 다르다.
  */
  useEffect(() => {
    if (!shouldPoll) return

    const controller = new AbortController()
    let timer: number | undefined

    const poll = () => {
      timer = window.setTimeout(() => {
        void nftMintsAdapter.getStatus(userId, controller.signal).then(
          (mint) => {
            if (controller.signal.aborted) return
            setState({ kind: 'ready', mint })
            // 아직 기다리는 상태면 이어서 묻는다. 판정을 여기서 다시 하는 것은 effect 가
            // 재실행되기 전에 다음 차례를 잡아야 하기 때문이다.
            if (mint.status !== null && pollWhile.includes(mint.status)) poll()
          },
          () => {
            if (!controller.signal.aborted) poll()
          },
        )
      }, intervalMs)
    }

    poll()

    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [shouldPoll, userId, pollWhile, intervalMs])

  return { state, reload, apply }
}
