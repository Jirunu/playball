// 어느 체인에 연결했는지 확인하고, 다르면 전환을 요청한다.
// -119 의 walletConnection 이 "누가 연결했나"를 담당한다면 여기는 "어디에 연결했나"를 담당한다.
//
// 지갑 API 는 chainId 를 16진수 문자열('0x7a69')로 주고받는다.
// 이 모듈 밖으로는 number 로만 내보내서 호출부가 진법을 신경 쓰지 않게 한다.

import {
  getEthereumProvider,
  getProviderErrorCode,
  toWalletError,
  type Eip1193Provider,
} from '@/features/wallet/lib/ethereum'
import { targetChain } from '@/features/wallet/model/networks'
import { WALLET_ERROR_CODES, WalletError } from '@/features/wallet/model/types'

/** EIP-1193. 사용자가 창에서 거부했다. */
const USER_REJECTED = 4001
/** EIP-3326. 지갑에 그 네트워크가 등록되어 있지 않다. */
const CHAIN_NOT_ADDED = 4902

function parseChainId(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const chainId = Number.parseInt(value, 16)
  return Number.isInteger(chainId) ? chainId : null
}

function requireProvider(): Eip1193Provider {
  const provider = getEthereumProvider()
  if (provider === null) throw new WalletError(WALLET_ERROR_CODES.NOT_INSTALLED)
  return provider
}

/** 현재 연결된 체인 ID. 창을 띄우지 않으므로 화면 진입 시 호출해도 된다. */
export async function getCurrentChainId(): Promise<number> {
  const provider = requireProvider()

  let raw: unknown
  try {
    raw = await provider.request({ method: 'eth_chainId' })
  } catch (cause) {
    throw toWalletError(cause)
  }

  const chainId = parseChainId(raw)
  if (chainId === null) {
    throw new WalletError(WALLET_ERROR_CODES.UNKNOWN, '연결된 네트워크를 읽지 못했습니다.')
  }
  return chainId
}

/**
 * 지갑에 대상 체인을 등록한다. 등록에 성공하면 MetaMask 가 그 체인으로 함께 전환하므로
 * 호출부는 switch 를 다시 부르지 않는다.
 */
async function addTargetChain(provider: Eip1193Provider): Promise<void> {
  // RPC 주소가 없으면 등록할 방법이 없다. Sepolia 처럼 지갑에 내장된 체인은 여기까지 오지 않는다.
  if (targetChain.rpcUrl === null) {
    throw new WalletError(WALLET_ERROR_CODES.NETWORK_NOT_ADDED)
  }

  await provider.request({
    method: 'wallet_addEthereumChain',
    params: [
      {
        chainId: targetChain.chainIdHex,
        chainName: targetChain.name,
        rpcUrls: [targetChain.rpcUrl],
        nativeCurrency: targetChain.nativeCurrency,
        ...(targetChain.explorerUrl === null
          ? {}
          : { blockExplorerUrls: [targetChain.explorerUrl] }),
      },
    ],
  })
}

/**
 * 대상 체인으로 전환을 요청한다. MetaMask 창이 뜬다.
 *
 * 등록되지 않은 체인이면 등록까지 이어서 요청한다. 로컬 hardhat(31337)은 각자 노트북에서
 * 도는 체인이라 MetaMask 가 알 방법이 없어서, 이 경로가 없으면 팀원 전원이 여기서 막힌다.
 *
 * 거부는 SWITCH_REJECTED 로 던진다. provider 는 연결 거부와 똑같이 4001 을 주는데,
 * 공용 매핑을 그대로 쓰면 "지갑 연결을 취소했습니다"라는 틀린 문구가 나간다.
 */
export async function requestNetworkSwitch(): Promise<void> {
  const provider = requireProvider()

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: targetChain.chainIdHex }],
    })
    return
  } catch (cause) {
    const code = getProviderErrorCode(cause)
    if (code === USER_REJECTED) throw new WalletError(WALLET_ERROR_CODES.SWITCH_REJECTED)
    if (code !== CHAIN_NOT_ADDED) throw toWalletError(cause)
  }

  // 여기부터는 미등록(4902) 경로다.
  try {
    await addTargetChain(provider)
  } catch (cause) {
    if (getProviderErrorCode(cause) === USER_REJECTED) {
      throw new WalletError(WALLET_ERROR_CODES.SWITCH_REJECTED)
    }
    throw toWalletError(cause)
  }
}

/**
 * 사용자가 MetaMask 에서 네트워크를 바꾸면 알려준다. 반환값은 구독 해제 함수다.
 *
 * MetaMask 문서는 이 시점에 페이지 리로드를 권장하지만 하지 않는다 —
 * 가입 폼에 입력한 값이 통째로 날아간다. 상태만 갱신하고 화면이 판단하게 둔다.
 */
export function subscribeToChainChange(listener: (chainId: number) => void): () => void {
  const provider = getEthereumProvider()
  if (provider === null) return () => {}

  const handler = (...args: unknown[]): void => {
    // 구독 콜백에서 던지면 잡을 곳이 없다. 읽을 수 없는 값이면 조용히 넘긴다.
    const chainId = parseChainId(args[0])
    if (chainId !== null) listener(chainId)
  }

  provider.on('chainChanged', handler)
  return () => provider.removeListener('chainChanged', handler)
}
