import { NFT_MINT_STATUSES, type NftMintStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import {
  PHOTO_FIELD_NAME,
  type NftMint,
  type NftMintResponse,
} from '@/features/nft-cards/model/types'

/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const nftMintsBase = (userId: string) =>
  `/api/v1/users/${encodeURIComponent(userId)}/nft-mints`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 상태값 판정.
 *
 * 🔴 **정본이 `@app/shared` 의 `NFT_MINT_STATUSES` 다.** 여기에 문자열을 다시 적지 않는다 —
 * `betting-events` 가 철자 하나(`CANCELED` vs `CANCELLED`) 때문에 목록이 통째로 안 뜨는
 * 버그를 안고 있었다. 같은 실수를 반복하지 않으려고 공용 배열만 본다.
 */
function isNftMintStatus(value: unknown): value is NftMintStatus {
  return typeof value === 'string' && (NFT_MINT_STATUSES as readonly string[]).includes(value)
}

/** `null` 이거나 문자열인 칸. 서버가 안 주면 `null` 로 맞춘다. */
function optionalString(value: unknown): string | null {
  if (typeof value === 'string' && value !== '') return value
  return null
}

/**
 * 발행 상태 파서.
 *
 * **`status` 의 `null` 을 살려서 나른다.** 여섯 상태 중 하나로 뭉개면 "시작한 적 없음" 과
 * "실패했음" 이 같아져 업로드 폼을 보여줄지 말지를 가를 수 없다.
 *
 * `mintId` 는 서버가 BIGINT 를 문자열로 주지만 목업·구버전이 숫자로 줄 여지가 있어
 * 둘 다 받아 `String()` 으로 맞춘다 (봉투 규칙 — bigint 는 문자열).
 *
 * 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다 (코드 규칙 3).
 */
export function parseNftMintResponse(value: unknown): NftMintResponse {
  if (!isRecord(value)) {
    throw new TypeError('발행 상태 응답 형식이 올바르지 않습니다.')
  }

  const { mintId, status } = value

  if (status !== null && !isNftMintStatus(status)) {
    throw new TypeError('발행 상태 응답 형식이 올바르지 않습니다.')
  }
  if (mintId !== null && typeof mintId !== 'string' && typeof mintId !== 'number') {
    throw new TypeError('발행 상태 응답 형식이 올바르지 않습니다.')
  }

  return {
    mintId: mintId === null ? null : String(mintId),
    status,
    imageCid: optionalString(value.imageCid),
    tokenId: optionalString(value.tokenId),
    txHash: optionalString(value.txHash),
    decideExpiresAt: optionalString(value.decideExpiresAt),
    createdAt: optionalString(value.createdAt),
  }
}

/** 외부 응답을 화면 모델로 옮기는 유일한 매퍼. 지금은 모양이 같아 옮기기만 한다. */
export function mapNftMint(value: NftMintResponse): NftMint {
  return {
    mintId: value.mintId,
    status: value.status,
    imageCid: value.imageCid,
    tokenId: value.tokenId,
    txHash: value.txHash,
    decideExpiresAt: value.decideExpiresAt,
    createdAt: value.createdAt,
  }
}

/**
 * 내 발행 현재 상태를 읽는다. **발행 이력이 없어도 200 이다** — 그때 `status` 가 `null` 이다.
 *
 * 조회라서 `AbortSignal` 을 받는다 (코드 규칙 9). 폴링이 언마운트 뒤에도 도는 것을 막는다.
 */
export async function fetchMintStatus(userId: string, signal?: AbortSignal): Promise<NftMint> {
  const data = await apiRequest<unknown>(`${nftMintsBase(userId)}/status`, { signal })
  return mapNftMint(parseNftMintResponse(data))
}

/**
 * 사진을 올려 발행을 시작한다. **201 이고 접수일 뿐이다** — 응답이 왔다고 이미지가 만들어진
 * 것이 아니다. 화면은 이어서 `fetchMintStatus` 를 폴링한다.
 *
 * 🔴 **`FormData` 로 보낸다.** BE 가 멀티파트로 받는 이유는 Express 본문 한도(100KB)를
 * 전역으로 풀지 않기 위해서다. `Content-Type` 은 **붙이지 않는다** — `client.ts` 가 그
 * 판단을 하고, 우리가 적어 넣으면 boundary 가 빠져 서버가 본문을 파싱하지 못한다.
 *
 * `AbortSignal` 을 받지 않는다 — 끊어도 서버가 만든 발행 행이 사라지지 않아, 실제로 생긴
 * 발행을 사용자에게 못 알려주는 상태가 된다 (코드 규칙 9).
 */
export async function uploadPhoto(userId: string, file: File): Promise<NftMint> {
  const body = new FormData()
  body.append(PHOTO_FIELD_NAME, file)

  const data = await apiRequest<unknown>(nftMintsBase(userId), { method: 'POST', body })
  return mapNftMint(parseNftMintResponse(data))
}
