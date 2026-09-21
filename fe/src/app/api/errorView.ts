// 잡은 unknown 을 화면이 그릴 수 있는 모양으로 바꾼다. 도메인을 모른다.

import { ApiError } from '@/app/api/client'
import { WalletError } from '@/features/wallet/model/types'

/**
 * 화면용 오류.
 *
 * 🔴 **`requestId` 를 담지 않는다** (S15P21A503-821). 서버는 오류마다 `requestId`(UUID)를
 * 내려주고 `ApiError` 가 그대로 들고 있지만, **화면에는 그리지 않기로 했다** — 값이 매번
 * 새로 발급돼 사용자가 "아까 그 번호" 를 다시 말할 수 없고, 그 번호를 받아 주는 문의 창구도
 * 없다. 필드를 남겨 두면 다음 화면이 옆 화면을 복사하면서 다시 그린다.
 * 추적은 네트워크 탭의 응답 본문과 서버 로그로 한다 (`docs/api_convention.md` §3).
 */
export type ErrorView = { message: string }

/** 같은 입력으로 다시 요청해 볼 수 있는 일시적 오류인지 판별한다. */
export function isRetryableError(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false
  return cause.code === 'NETWORK_ERROR' || (cause.status >= 500 && cause.status < 600)
}

/**
 * `instanceof ApiError` 판별을 한 곳에 모은다.
 *
 * 🔴 **문구를 우리가 정한 오류만 화면으로 내보낸다.** 그 밖의 `Error` 는 `message` 를 버리고
 * `fallback` 을 쓴다 — 안 그러면 `Cannot read properties of undefined` 같은 내부 문구가
 * 사용자에게 그대로 뜬다. 실제로 겪은 사고라 방어가 한 화면
 * (`features/betting-events/lib/detailError.ts`)에만 있었고, 호출처가 42곳이라 화면마다
 * 다시 쓰면 반드시 한 곳이 빠진다. 그래서 이 계층으로 올렸다 (S15P21A503-821).
 *
 * `WalletError` 만 예외다. 이 파일은 도메인을 모르지만 `WALLET_ERROR_MESSAGES` 는 우리가 쓴
 * 한국어 안내("MetaMask 잠금을 해제한 뒤…")라, 버리면 지갑 흐름이 "…하지 못했어요" 한 문장
 * 으로 뭉개진다. 이 예외를 호출처로 미루면 컴파일러가 누락을 잡아주지 못한다.
 */
export function toErrorView(cause: unknown, fallback: string): ErrorView {
  if (cause instanceof ApiError) return { message: cause.message }
  if (cause instanceof WalletError) return { message: cause.message }
  return { message: fallback }
}

/**
 * `toErrorView` 의 문자열판. **오류 문구를 `useState<string | null>` 에 담는 화면용이다.**
 *
 * 🔴 **방어를 여기에 다시 쓰지 않는다.** `toErrorView` 를 그대로 부르므로 통과 규칙
 * (`ApiError`·`WalletError` 만)이 이 파일에 한 벌로 남는다. 위를 고치면 이쪽도 같이 바뀐다.
 *
 * 왜 따로 두는가 (S15P21A503-829): 문자열 하나가 필요한 자리에서는
 * `toErrorView(cause, f).message` 가 손으로 쓴 `instanceof` 삼항식보다 **길다.** 위험한 길이
 * 안전한 길보다 짧으면 반복되고, 실제로 그렇게 우회한 자리가 다섯 줄 남아 있었다.
 * 그래서 **안전한 길을 가장 짧게** 만든다.
 */
export function toErrorMessage(cause: unknown, fallback: string): string {
  return toErrorView(cause, fallback).message
}
