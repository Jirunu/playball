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

/* ── 민팅 서명 (S15P21A503-767) ── */

export type Eip712Field = { name: string; type: string }

export type Eip712Domain = {
  name: string
  version: string
  chainId: number
  verifyingContract: string
}

/**
 * 지갑에 **그대로** 넘길 서명 문서. `eth_signTypedData_v4` 의 인자 규격이다.
 *
 * `types` 에 `EIP712Domain` 이 들어 있고 **빼지 않는다** — 지갑이 요구한다.
 * (되뽑을 때는 반대로 빼야 하는데, 그 처리는 `features/wallet` 안에 있다.)
 *
 * 🔴 **값을 다듬지 않는다.** `nonce` 를 정규화하거나 `deadline` 을 `Date` 로 바꾸는 순간
 * 서명이 깨진다. 실패는 수십 초 뒤 온체인 거절로만 드러난다.
 */
export type MintCardSigningDocument = {
  primaryType: 'MintCard'
  domain: Eip712Domain
  types: Record<string, Eip712Field[]>
  message: {
    /** 카드를 받을 주소. 서명자와 같아야 한다. */
    owner: string
    /** 이미지 CID. **`ipfs://` 접두사가 없다.** */
    cid: string
    /** uint256 10진수 문자열. 계정 논스가 아니다. */
    nonce: string
    /** **유닉스 초 정수.** ISO 문자열이 아니다 — 제출할 때만 ISO 로 바꾼다. */
    deadline: number
  }
}

/**
 * 민팅(관문 통과) 응답.
 *
 * 🔴 **이 값을 받았다는 것은 마일리지가 이미 빠졌다는 뜻이다.** 화면은 여기서부터
 * 되돌릴 수 없는 구간으로 본다.
 */
export type MintResult = {
  /** 컨트랙트에 저장될 이미지 CID. `ipfs://` 접두사가 없다. */
  cid: string
  /** 차감된 마일리지. 차감 **시점의 금액**이라 상수가 바뀌어도 이 값은 그대로다. */
  spentMileage: string
  /** 지갑에 그대로 넘길 EIP-712 문서. */
  signingDocument: MintCardSigningDocument
}

/**
 * 서명 제출 본문.
 *
 * 🔴 **`deadline` 이 서명 문서와 다른 형식이다.** 서명 대상은 유닉스 초 정수인데 이 요청은
 * **UTC 오프셋을 포함한 ISO 8601** 을 요구한다. 서버가 받은 ISO 를
 * `Math.floor(new Date(iso).getTime() / 1000)` 로 되돌려 서명을 검증하므로, **서명한 그
 * 정수**에서 만들어야 왕복이 정확히 맞는다. 새로 만들거나 반올림하면 복원 주소가 달라져
 * 422 가 된다. 변환은 `toSubmitSignatureRequest` 한 곳에서만 한다.
 *
 * `owner`·`cid` 는 보내지 않는다 — 서버가 세션과 행에서 채운다.
 */
export type SubmitSignatureRequest = {
  nonce: string
  deadline: string
  signature: string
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

/* ── 성별 (S15P21A503-875) ── */

/**
 * 멀티파트 본문에서 성별이 실리는 칸 이름.
 *
 * ⚠️ **대조할 서버 코드가 아직 없다** — BE 쪽(S15P21A503-873)이 시작 전이라 근거는 티켓
 * 본문뿐이다. 이름이 어긋나면 연동 시점에 400 이 되고, 고칠 곳은 이 한 줄이다.
 */
export const GENDER_FIELD_NAME = 'gender'

/**
 * 생성에 쓰는 성별.
 *
 * 🔴 **값의 정본은 GPU 계약이다** (`docs/ai_api_contract.md` §7-2 · S15P21A503-873).
 * 화면에 보이는 말(`남성`·`여성`)과 섞지 않는다 — 전송값은 이 소문자 영문 둘뿐이다.
 *
 * **`@app/shared` 가 아니라 여기 있는 이유**는 아직 그쪽에 성별이 없어서다. 구단과 달리
 * `users` 에 저장하는 값이 아니라 업로드마다 고르는 생성 파라미터라, 지금 이 값을 읽는 곳이
 * FE 의 이 feature 하나다. BE 가 공용 상수를 올리면 그때 import 로 바꾼다.
 */
export const NFT_CARD_GENDERS = ['male', 'female'] as const

export type NftCardGender = (typeof NFT_CARD_GENDERS)[number]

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
