// 잡은 unknown 을 화면이 그릴 수 있는 모양으로 바꾼다. 도메인을 모른다.

import { ApiError } from '@/app/api/client'

/**
 * 화면용 오류.
 *
 * requestId 는 optional 이다. 서버가 낸 오류에만 붙고, 아래에는 없다.
 *   NETWORK_ERROR       서버에 닿지 못해 응답 자체가 없다
 *   UNEXPECTED_RESPONSE 봉투가 아닌 응답 (nginx 502 같은 것)
 *   WalletError         MetaMask 쪽 오류라 서버와 무관하다
 *   목업 어댑터가 던지는 ApiError
 */
export type ErrorView = { message: string; requestId?: string }

/** 같은 입력으로 다시 요청해 볼 수 있는 일시적 오류인지 판별한다. */
export function isRetryableError(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false
  return cause.code === 'NETWORK_ERROR' || (cause.status >= 500 && cause.status < 600)
}

/**
 * `instanceof ApiError` 판별을 한 곳에 모은다.
 *
 * 이걸 안 두면 오류를 보여주는 화면마다 같은 분기를 다시 쓰게 되고, 한 곳이라도 빠뜨리면
 * 그 화면에서만 오류 번호가 조용히 사라진다.
 */
export function toErrorView(cause: unknown, fallback: string): ErrorView {
  if (cause instanceof ApiError) {
    return { message: cause.message, requestId: cause.requestId }
  }
  return { message: cause instanceof Error ? cause.message : fallback }
}
