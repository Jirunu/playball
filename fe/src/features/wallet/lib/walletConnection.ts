// 지갑 연결과 계정 상태. 회원가입뿐 아니라 충전·베팅·정산 수령에서도 이 모듈을 쓴다.
//
// 주소는 소문자로 정규화해 내보낸다. 이더리움 주소는 소문자 표기와 체크섬 표기(대소문자 혼용)가
// 같은 주소인데 문자열 비교로는 다르다. 저장·전달을 소문자로 통일하지 않으면
// "이 베팅이 내 지갑에서 왔나" 대조가 조용히 실패한다. 체크섬은 표시할 때만 쓴다.

import { getAddress, isAddress } from 'ethers'

import {
  getEthereumProvider,
  requestFromWallet,
  toWalletError,
} from '@/features/wallet/lib/ethereum'
import { WALLET_ERROR_CODES, WalletError, type WalletStatus } from '@/features/wallet/model/types'

function normalizeAddress(value: unknown): string {
  // 소문자로 낮춘 뒤 형식을 검사한다. isAddress 는 대소문자가 섞인 주소를 받으면
  // 체크섬까지 검증하는데, 체크섬을 맞춰 주지 않는 지갑에서는 연결 자체가 막힌다.
  // 우리는 어차피 소문자로만 비교하므로 40자리 hex 인지만 확인하면 충분하다.
  const lowered = typeof value === 'string' ? value.toLowerCase() : ''
  if (!isAddress(lowered)) {
    throw new WalletError(WALLET_ERROR_CODES.UNKNOWN, '지갑 주소를 읽지 못했습니다.')
  }
  return lowered
}

function firstAddressOrNull(accounts: unknown): string | null {
  if (!Array.isArray(accounts) || accounts.length === 0) return null
  return normalizeAddress(accounts[0])
}

/**
 * 지갑 연결을 요청한다. MetaMask 창이 뜬다.
 * 거부·잠금·중복 요청은 WalletError 의 code 로 구분된다.
 */
export async function connectWallet(): Promise<string> {
  const accounts = await requestFromWallet('eth_requestAccounts')

  // 잠긴 지갑은 사용자가 해제하지 않으면 빈 배열을 돌려준다.
  const address = firstAddressOrNull(accounts)
  if (address === null) throw new WalletError(WALLET_ERROR_CODES.LOCKED)

  return address
}

/**
 * 계정 선택 창을 띄운다. 이미 연결된 지갑에서 **계정을 바꾸게** 하는 유일한 방법이다.
 *
 * `eth_requestAccounts` 로는 안 된다 — 연결이 이미 있으면 창 없이 지금 계정을 그대로
 * 돌려준다. 등록 지갑과 다른 계정이 물려 있는 상황에서 필요한 것은 "연결" 이 아니라
 * "전환" 이라, 권한을 다시 요청해 선택 창을 강제한다.
 *
 * 사용자가 창에서 **같은 계정을 그대로 고를 수 있다.** 그때는 반환 주소가 그대로라 화면의
 * 불일치 경고도 그대로 남는다 — 해결됐다고 말하지 않는 것이 맞다.
 */
export async function requestAccountSelection(): Promise<string> {
  await requestFromWallet('wallet_requestPermissions', [{ eth_accounts: {} }])

  // 권한 요청 응답에도 계정이 들어 있지만 형식이 지갑마다 다르다. 조회로 한 번 더 읽는다.
  const address = firstAddressOrNull(await requestFromWallet('eth_accounts'))
  if (address === null) throw new WalletError(WALLET_ERROR_CODES.LOCKED)

  return address
}

/**
 * 현재 연결 상태를 조회한다. 창을 띄우지 않으므로 화면 진입 시 호출해도 된다.
 * 미설치와 미연결을 구분해서 돌려준다 — 설치 안내와 연결 버튼이 다른 화면이라서다.
 */
export async function getWalletStatus(): Promise<WalletStatus> {
  const provider = getEthereumProvider()
  if (provider === null) return { kind: 'NOT_INSTALLED' }

  let accounts: unknown
  try {
    accounts = await provider.request({ method: 'eth_accounts' })
  } catch (cause) {
    throw toWalletError(cause)
  }

  const address = firstAddressOrNull(accounts)
  return address === null ? { kind: 'DISCONNECTED' } : { kind: 'CONNECTED', address }
}

/**
 * 사용자가 MetaMask 에서 계정을 바꾸면 알려준다. 연결이 끊기면 null 이 온다.
 * 1계정 1지갑이라 바인딩된 지갑이 아닌 계정으로 서명하는 상황을 여기서 잡아야 한다.
 * 반환값은 구독 해제 함수다. effect 정리에서 반드시 호출한다.
 */
export function subscribeToAccountChange(listener: (address: string | null) => void): () => void {
  const provider = getEthereumProvider()
  if (provider === null) return () => {}

  const handler = (...args: unknown[]): void => {
    listener(firstAddressOrNull(args[0]))
  }

  provider.on('accountsChanged', handler)
  return () => provider.removeListener('accountsChanged', handler)
}

/** 화면에 보여줄 때만 쓴다. 저장·전달에는 소문자 주소를 그대로 쓴다. */
export function toChecksumAddress(address: string): string {
  return getAddress(address)
}
