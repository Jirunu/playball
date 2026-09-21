/* ── NFT 카드 발행 (S15P21A503-766) ── */

import type { NftMintStatus } from '@app/shared'

/**
 * 발행 현재 상태의 API 응답 (`GET /users/{userId}/nft-mints/status`).
 * 외부 응답 모양을 그대로 보존한다.
 *
 * 🔴 **`status` 가 `null` 이면 "발행을 시작한 적이 없다"** 는 뜻이고 상태값이 아니다.
 * `NFT_MINT_STATUSES` 여섯에 없다.
 *
 * ⚠️ **이미지가 여기 없다.** 화면이 이 응답을 몇 초마다 폴링하므로 수 MB 짜리 생성 결과를
 * 실을 수 없다 — 그것은 `GET :mintId/generated-image` 다 (S15P21A503-767 이 쓴다).
 */
export type NftMintResponse = {
  mintId: string | null
  status: NftMintStatus | null
  imageCid: string | null
  tokenId: string | null
  txHash: string | null
  decideExpiresAt: string | null
  createdAt: string | null
}

/**
 * 화면이 쓰는 발행 한 건.
 *
 * 응답과 모양이 같다 — 파생할 것이 없다. 그래도 타입을 나눠 두는 것은 **계약이 바뀔 때
 * 화면까지 흔들리지 않게** 하기 위해서다 (코드 규칙 3).
 */
export type NftMint = {
  /** 발행 행 ID. `status` 가 `null` 이면 이것도 `null` 이다. */
  mintId: string | null
  /** `null` 은 "시작한 적 없음". 상태값이 아니다. */
  status: NftMintStatus | null
  /** IPFS CID. **`ipfs://` 접두사가 없다** — 열람 URL 조립은 S15P21A503-768 이 한다. */
  imageCid: string | null
  /**
   * 발행된 토큰 번호. 체인이 정하는 값이라 인덱서가 반영할 때까지 `null` 이다 —
   * `MINTING` 인데 `null` 인 구간이 정상이다.
   *
   * **`number` 로 다루지 않는다** (코드 규칙 4). uint256 이라 정밀도를 잃는다.
   */
  tokenId: string | null
  /** 체인 전송 트랜잭션 해시. 전송 전에는 `null`. */
  txHash: string | null
  /**
   * 결정 시간이 끝나는 시각. **`DECIDING` 일 때만 값이 있다.**
   *
   * 남은 초가 아니라 만료 **시각**인 것이 계약이다 — 남은 초로 주면 응답 지연과 시계 차이로
   * 화면의 카운트다운이 튄다.
   */
  decideExpiresAt: string | null
  /** 발행을 시작한 시각. ISO 8601. */
  createdAt: string | null
}

/* ── 업로드 제약 ── */

/**
 * 🔴 **BE 의 `nft-image-upload.ts` 와 같은 값이어야 한다.** 어긋나면 화면이 통과시킨 파일이
 * 서버에서 400 이 되거나, 반대로 올릴 수 있는 파일을 화면이 막는다.
 *
 * 여기 값은 **왕복을 줄이는 장치**이지 판정의 정본이 아니다. 서버는 헤더뿐 아니라 실제
 * 시그니처 바이트까지 보고, 우리는 그것을 못 본다.
 */
export const PHOTO_FIELD_NAME = 'image'

/** 5MB. BE `NFT_IMAGE_MAX_BYTES` 와 같다. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024

/** BE `NFT_IMAGE_MIME_TYPES` 와 같다. */
export const PHOTO_MIME_TYPES = ['image/png', 'image/jpeg'] as const

/**
 * 생성 소요 시간 상한 (초). 안내 문구에만 쓴다 — 판정은 서버가 한다.
 *
 * GPU 실측은 **한 장당 10~18초, 순차 처리**다(2026-09-21 확인). 동시 건수 상한이 10 이라
 * 마지막 사람의 완료가 `10 × 18 + 폴링 5 = 185초` 이고, 서버는 여기에 여유를 둔 240초를
 * 상한으로 쓴다 (`NFT_GENERATION_TIMEOUT_SECONDS`).
 *
 * 🔴 **서버 값과 같이 움직여야 한다.** 여기가 작으면 화면이 "3분" 이라 해 놓고 서버는
 * 4분까지 기다려, 사용자가 포기한 뒤에 결과가 나온다.
 */
export const GENERATION_TIMEOUT_SECONDS = 240

/** 상태 폴링 간격 (ms). AI 계약의 GPU→BE 폴링 주기(5초)와 맞춘다. */
export const STATUS_POLL_INTERVAL_MS = 5_000
