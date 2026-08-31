// EIP-1193 provider(window.ethereum)에 닿는 가장 낮은 층.
// 연결·계정 조회는 표준 API 로 충분해서 ethers 를 쓰지 않는다.
// 네트워크 확인·전환(-120)도 표준 API 로 한다. ethers 는 주소 검증과 서명(-122)에서만 쓴다.

import {
  WALLET_ERROR_CODES,
  WalletError,
  type WalletErrorCode,
} from '@/features/wallet/model/types'

export type Eip1193Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
  on(event: string, listener: (...args: unknown[]) => void): void
  removeListener(event: string, listener: (...args: unknown[]) => void): void
  isMetaMask?: boolean
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider
  }
}

export function getEthereumProvider(): Eip1193Provider | null {
  if (typeof window === 'undefined') return null
  return window.ethereum ?? null
}

export function isWalletInstalled(): boolean {
  return getEthereumProvider() !== null
}

// EIP-1193 이 정한 표준 오류 코드다. 지갑마다 문구는 달라도 이 숫자는 같다.
const PROVIDER_ERROR_CODES: Record<number, WalletErrorCode> = {
  4001: WALLET_ERROR_CODES.USER_REJECTED,
  [-32002]: WALLET_ERROR_CODES.REQUEST_PENDING,
}

function isProviderError(value: unknown): value is { code: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'number'
  )
}

/**
 * provider 오류의 숫자 코드를 그대로 꺼낸다.
 * 공용 매핑(PROVIDER_ERROR_CODES)에 없는 코드를 호출부가 직접 봐야 할 때 쓴다.
 * 예: 4902 는 네트워크 전환 요청에서만 나오므로 공용 매핑에 넣지 않는다.
 */
export function getProviderErrorCode(cause: unknown): number | undefined {
  return isProviderError(cause) ? cause.code : undefined
}

/** provider 가 던진 것을 도메인 오류로 옮긴다. 화면은 code 로만 분기한다. */
export function toWalletError(cause: unknown): WalletError {
  if (cause instanceof WalletError) return cause
  const code = isProviderError(cause) ? PROVIDER_ERROR_CODES[cause.code] : undefined
  return new WalletError(code ?? WALLET_ERROR_CODES.UNKNOWN)
}

/** provider 가 없으면 NOT_INSTALLED 로 던진다. 호출부가 매번 null 검사를 하지 않아도 되게. */
export async function requestFromWallet(method: string, params?: unknown[]): Promise<unknown> {
  const provider = getEthereumProvider()
  if (provider === null) throw new WalletError(WALLET_ERROR_CODES.NOT_INSTALLED)

  try {
    return await provider.request({ method, params })
  } catch (cause) {
    throw toWalletError(cause)
  }
}
