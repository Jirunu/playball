import {
  MINT_CARD_EIP712_TYPES,
  buildPlayerCardEip712Domain,
  issueNonce,
  type NftMintStatus,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import { getWalletStatus, targetChain } from '@/features/wallet'
import type { NftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapterPort'
import {
  mapNftMint,
  parseMintResult,
  parseNftMintResponse,
} from '@/features/nft-cards/api/nftMintsApi'
import {
  PHOTO_MAX_BYTES,
  PHOTO_MIME_TYPES,
  type Eip712Field,
  type MintResult,
  type NftCardGender,
  type NftMint,
  type SubmitSignatureRequest,
} from '@/features/nft-cards/model/types'

/**
 * 🔴 **개발 확인용 스위치.** `null` 이 아니면 그 상태를 가진 발행이 이미 있는 것처럼
 * 행동한다.
 *
 * FE 에 테스트 러너가 없어서 분기를 눈으로 볼 방법이 이것뿐입니다. 평소 흐름
 * (업로드 → 생성 → 결정 → 민팅)으로 닿을 수 없는 자리를 확인할 때만 켠다.
 *
 * ⚠️ **확인이 끝나면 `null` 로 되돌린다.** 켜 둔 채 커밋하면 목업 환경의 모든 사용자가
 * 그 상태에 갇힌다.
 */
const SEED_STATUS: NftMintStatus | null = null

/**
 * 🔴 **개발 확인용 스위치.** `true` 면 업로드가 서버처럼 `422 NFT_MINT_TEAM_REQUIRED` 로
 * 거절된다 — 응원 구단(`users.supportedTeam`)을 아직 안 고른 계정이다.
 *
 * 🔴 **BE 가 실제로 이 코드를 던진다** (S15P21A503-759, 2026-09-21 머지).
 * `nft-mints.service.ts` 의 `startGeneration` 이 `users.supportedTeam` 이 비면 422 로
 * 막는다. 이 스위치는 그 상태의 계정을 만들지 않고 화면만 보기 위한 것이다.
 *
 * ⚠️ 코드 이름은 `ai_api_contract.md` §7-2 가 정한 것이 아니다 — §7-2 는 *"NULL 이면
 * GPU 호출 전에 막아야 한다"* 까지만 정하고 코드·흐름은 **BE/FE 가 정한다**고 명시한다.
 * 이름이 맞은 것은 결과적으로 그렇게 된 것이고, 정본은 `be/src/common/errors/codes.ts` 다.
 *
 * ⚠️ **확인이 끝나면 `false` 로 되돌린다.** 켜 둔 채 커밋하면 목업 환경에서 아무도 사진을
 * 올리지 못한다.
 */
const SEED_TEAM_MISSING = false

/**
 * 업로드 거절 일곱 갈래. 코드마다 상태와 뜻이 다르다 (S15P21A503-827 · -759).
 *
 * `PAYLOAD_TOO_LARGE` 만 서버 코드가 아니다 — nginx 가 상한을 넘긴 본문을 끊었을 때
 * `client.ts` 가 만드는 코드다. 목업은 `client.ts` 를 거치지 않으므로 그 결과만 흉내 낸다.
 */
const UPLOAD_REJECTIONS = {
  NFT_IMAGE_UNSUPPORTED_TYPE: 400,
  NFT_IMAGE_TOO_LARGE: 400,
  NFT_ALREADY_MINTED: 409,
  NFT_MINT_IN_PROGRESS: 409,
  PAYLOAD_TOO_LARGE: 413,
  // 생성 파이프라인 쪽 거절 (S15P21A503-759). 앞 넷과 달리 사용자가 고칠 것이 없다.
  NFT_GENERATION_BUSY: 429,
  NFT_GENERATION_UNAVAILABLE: 502,
} as const

/**
 * 🔴 **개발 확인용 스위치.** `null` 이 아니면 업로드가 **무조건** 그 코드로 거절된다.
 *
 * 🔴 **일곱 갈래 전부 평소 흐름으로는 닿을 수 없다.** 앞 넷은 `checkPhotoFile` 과
 * 상태별 리다이렉트가 제출 자체를 막고(형식·크기가 틀린 파일은 제출 버튼이 잠기고,
 * 이미 발행했거나 진행 중이면 이 화면에 머물지 않는다), 413 은 브라우저 검사가 5MB 에서
 * 끊는데 nginx 상한이 6m 이라 아예 나갈 수 없다. 뒤 둘은 GPU 서버 사정이라 이쪽에서
 * 만들 수 없다. **서버 판정이 정본**이라 화면은 일곱을 다 처리해야 하고, 그것을 눈으로
 * 보는 길이 이 스위치뿐이다.
 *
 * 문구를 싣지 않는다 — 일곱 다 `client.ts` 사전에 있어서 `ApiError` 가 거기서 집어 온다.
 * 사전 문구는 BE 가 실제로 던지는 문장에 맞춰 두었다.
 *
 * ⚠️ **확인이 끝나면 `null` 로 되돌린다.** 켜 둔 채 커밋하면 목업 환경에서 아무도 사진을
 * 올리지 못한다. 위의 `SEED_TEAM_MISSING` 도 같은 자리를 막으므로 함께 확인한다.
 */
const SEED_UPLOAD_REJECTION: keyof typeof UPLOAD_REJECTIONS | null = null

/** 목업이 이미지를 "만드는" 데 쓰는 시간. 실제 GPU 는 수십 초 걸린다. */
const GENERATING_MS = 8_000

/** 결정 시간 30분. ADR-0014 가 정한 값이고 BE 만료 배치가 같은 기준을 본다. */
const DECIDE_WINDOW_MS = 30 * 60 * 1_000

/** 서명 제출 뒤 체인 확정까지. 실제로는 워커 주기 + 블록 시간이다. */
const CONFIRM_MS = 5_000

/** 서명 문서 유효 기간. BE `MINT_SIGNATURE_TTL_SECONDS` 와 같다. */
const SIGNATURE_TTL_SECONDS = 600

/**
 * BE 의 `MOCK_PLAYER_CARD_ADDRESS` 와 같은 값이다. 규약대로 **티켓 번호를 끝에 박아**
 * 로그와 서명 창에서 가짜임이 바로 드러나게 한다.
 */
const MOCK_PLAYER_CARD_ADDRESS = '0x0000000000000000000000000000000000000761'

/** 형식만 실제와 같은 자리표시자 CID. 실제 Pinata CID 가 아니다. */
const MOCK_CID = 'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4'

/** 지갑을 연결하지 않은 채 흐름을 보고 싶을 때 쓰는 자리표시자. */
const MOCK_OWNER = '0x0000000000000000000000000000000000000766'

/**
 * 지갑에 넘길 문서에는 `EIP712Domain` 이 **있어야 한다.** 빠지면 지갑이 도메인을 해석하지
 * 못해 서명 창을 띄우지 않는다.
 */
const EIP712_DOMAIN_FIELDS: Eip712Field[] = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
]

/** 1×1 투명 PNG. 결과 이미지 자리를 채워 `<img>` 가 실제로 그려지는지 볼 수 있게 한다. */
const MOCK_IMAGE_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/**
 * 목업 발행 한 줄.
 *
 * `phase` 가 `AUTO` 면 **시각으로 상태를 계산**하고, 사용자가 되돌릴 수 없는 행동을 하면
 * 그 자리에 못이 박힌다 — 시간이 지나도 `MINTING` 이 `EXPIRED` 로 바뀌면 안 되기 때문이다.
 */
type MockMint = {
  mintId: string
  startedAt: number
  phase: 'AUTO' | 'MINTING' | 'EXPIRED'
  /** 서명이 제출된 시각. 이것이 있어야 "전송" 이 시작된다. */
  signedAt?: number
  /** 체인이 정하는 값이라 전송이 나간 뒤에야 생긴다. */
  tokenId?: string
}

/**
 * 프론트 내부 목업. **사용자별로 하나**다 — 발행이 계정당 한 번이라 컬렉션이 아니다.
 *
 * 🔴 **타이머를 쓰지 않는다.** 시각만 적어 두고 읽을 때 경과로 계산한다. `setTimeout` 으로
 * 전이시키면 화면을 떠나는 순간 타이머가 사라져 상태가 굳는다 — 폴링을 확인하려고 만든
 * 목업이 정작 화면 이동에서 거짓말을 하게 된다.
 *
 * ⚠️ **브라우저를 새로고침하면 이 Map 이 비어 "발행한 적 없음" 으로 돌아간다.** 메모리에만
 * 있어서다. 다른 목업 어댑터도 같다.
 */
export class MockNftMintsAdapter implements NftMintsAdapter {
  private readonly mints = new Map<string, MockMint>()
  private nextId = 1
  private nextTokenId = 1

  getStatus(userId: string): Promise<NftMint> {
    return Promise.resolve(this.read(userId))
  }

  /*
    `_gender` 를 검사하지 않는다 (S15P21A503-875). 타입이 이미 두 값으로 좁혀 놓아서 여기서
    다시 보면 **일어날 수 없는 상황에 대한 예외 처리**가 된다. 허용 범위 밖 입력을 거절하는
    것은 API 경계의 일이다 (S15P21A503-873).
  */
  uploadPhoto(userId: string, file: File, _gender: NftCardGender): Promise<NftMint> {
    if (SEED_UPLOAD_REJECTION !== null) {
      return Promise.reject(
        new ApiError(SEED_UPLOAD_REJECTION, UPLOAD_REJECTIONS[SEED_UPLOAD_REJECTION]),
      )
    }

    /*
      서버와 같은 코드로 거절한다. 화면의 오류 분기를 목업으로 확인할 수 있어야 한다.

      **문구를 싣지 않는다** (S15P21A503-827). 네 코드 모두 `client.ts` 사전에 있고, 그
      문구는 BE 가 실제로 던지는 문장에 맞춰 두었다. 여기서 따로 쓰면 목업 화면과 배포본
      화면의 문장이 갈린다.
    */
    if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
      return Promise.reject(new ApiError('NFT_IMAGE_UNSUPPORTED_TYPE', 400))
    }
    if (file.size > PHOTO_MAX_BYTES) {
      return Promise.reject(new ApiError('NFT_IMAGE_TOO_LARGE', 400))
    }

    const current = this.read(userId)

    // 409 를 둘로 가르는 것이 계약이다 — 앞은 기회를 다 쓴 것이고 뒤는 지금 진행 중인 것이라
    // 화면이 해야 할 일이 다르다 (BE `codes.ts`).
    if (current.status === 'MINTING' || current.status === 'MINTED') {
      return Promise.reject(new ApiError('NFT_ALREADY_MINTED', 409))
    }
    if (current.status === 'GENERATING' || current.status === 'DECIDING') {
      return Promise.reject(new ApiError('NFT_MINT_IN_PROGRESS', 409))
    }

    /*
      마지막에 본다. **진행 중인 발행이 있으면 구단 이야기를 꺼낼 자리가 아니다** — 그
      사용자가 지금 할 일은 결과를 기다리는 것이지 프로필을 고치는 것이 아니다. BE 도
      GPU 를 부르기 직전에야 `supportedTeam` 을 읽는다 (AI 계약 §7-2).

      문구를 싣지 않는다. 이 코드는 `client.ts` 사전에 있어서 `ApiError` 가 거기서 집어
      온다 — 위 네 코드도 사전에 들어와(S15P21A503-827) 같은 방식이 됐다.
    */
    if (SEED_TEAM_MISSING) {
      return Promise.reject(new ApiError('NFT_MINT_TEAM_REQUIRED', 422))
    }

    const mintId = String(this.nextId)
    this.nextId += 1
    this.mints.set(userId, { mintId, startedAt: Date.now(), phase: 'AUTO' })

    return Promise.resolve(this.read(userId))
  }

  getGeneratedImage(userId: string, mintId: string): Promise<string> {
    const current = this.read(userId)
    // 결정 대기 구간 전용이다. 비워진 행·남의 행·없는 행이 전부 같은 404 다.
    if (current.mintId !== mintId || current.status !== 'DECIDING') {
      return Promise.reject(
        new ApiError('NOT_FOUND', 404, '볼 수 있는 생성 결과가 없습니다.'),
      )
    }
    return Promise.resolve(MOCK_IMAGE_DATA_URI)
  }

  async mint(userId: string, mintId: string): Promise<MintResult> {
    const current = this.read(userId)
    if (current.mintId !== mintId) {
      throw new ApiError('NOT_FOUND', 404, '발행 대상을 찾을 수 없습니다.')
    }
    // 문구는 싣지 않는다 — 업로드 쪽과 같은 코드라 문장이 갈리면 안 된다 (S15P21A503-827).
    if (current.status === 'MINTING' || current.status === 'MINTED') {
      throw new ApiError('NFT_ALREADY_MINTED', 409)
    }
    if (current.status !== 'DECIDING') {
      throw new ApiError(
        'NFT_MINT_NOT_READY',
        409,
        '지금은 발행할 수 있는 상태가 아닙니다.',
      )
    }

    const row = this.mints.get(userId)
    if (row === undefined) {
      throw new ApiError('NOT_FOUND', 404, '발행 대상을 찾을 수 없습니다.')
    }

    // 🔴 여기가 되돌릴 수 없는 지점이다. 차감과 핀이 끝난 것으로 친다.
    row.phase = 'MINTING'

    const wallet = await getWalletStatus()
    const nowSeconds = Math.floor(Date.now() / 1000)

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다 (코드 규칙 3).
    return parseMintResult({
      cid: MOCK_CID,
      spentMileage: '1000',
      signingPayload: {
        primaryType: 'MintCard',
        // 🔴 **마켓용이 아니라 PlayerCard 용 도메인이다.** 둘은 name·version 이 달라
        //    바꿔 쓰면 서명이 전부 거부된다.
        domain: buildPlayerCardEip712Domain(targetChain.chainId, MOCK_PLAYER_CARD_ADDRESS),
        types: {
          EIP712Domain: EIP712_DOMAIN_FIELDS,
          MintCard: [...MINT_CARD_EIP712_TYPES.MintCard],
        },
        message: {
          owner: wallet.kind === 'CONNECTED' ? wallet.address : MOCK_OWNER,
          cid: MOCK_CID,
          // 백엔드와 같은 함수로 만든다 — 자릿수·표기가 실제와 같아야 파서가 의미를 갖는다.
          nonce: issueNonce(),
          deadline: nowSeconds + SIGNATURE_TTL_SECONDS,
        },
      },
    })
  }

  submitSignature(
    userId: string,
    mintId: string,
    request: SubmitSignatureRequest,
  ): Promise<NftMint> {
    const row = this.mints.get(userId)
    if (row === undefined || row.mintId !== mintId) {
      return Promise.reject(new ApiError('NOT_FOUND', 404, '발행 대상을 찾을 수 없습니다.'))
    }
    // 서명은 덮어쓸 수 없다. 바뀌면 이미 서명된 전송 바이트와 어긋난다.
    if (row.phase !== 'MINTING' || row.signedAt !== undefined) {
      return Promise.reject(
        new ApiError('NFT_MINT_NOT_READY', 409, '지금은 서명을 제출할 수 있는 상태가 아닙니다.'),
      )
    }
    // 서버가 보는 것과 같은 기준으로 만료를 본다 — 유효 시간이 지난 서명은 릴레이어가
    // 가스를 태운 뒤에야 거절당하므로 여기서 막는다.
    if (new Date(request.deadline).getTime() <= Date.now()) {
      return Promise.reject(
        new ApiError(
          'NFT_MINT_SIGNATURE_EXPIRED',
          422,
          '서명 유효 시간이 지났습니다. 다시 서명해 주세요.',
        ),
      )
    }

    row.signedAt = Date.now()
    // 체인이 매기는 번호다. 서명이 접수돼 전송이 시작되는 시점에 정해진 것으로 친다.
    row.tokenId = String(this.nextTokenId)
    this.nextTokenId += 1
    return Promise.resolve(this.read(userId))
  }

  discard(userId: string, mintId: string): Promise<void> {
    const row = this.mints.get(userId)
    const current = this.read(userId)
    if (row === undefined || row.mintId !== mintId) {
      return Promise.reject(new ApiError('NOT_FOUND', 404, '발행 대상을 찾을 수 없습니다.'))
    }
    // 만료 배치와 같은 규약 — `DECIDING` 만 건드린다. `MINTING` 을 지우면 사용자는 돈을
    // 냈는데 NFT 도 없고 되돌릴 근거도 사라진다.
    if (current.status !== 'DECIDING') {
      return Promise.reject(
        new ApiError('NFT_MINT_NOT_READY', 409, '지금은 폐기할 수 있는 상태가 아닙니다.'),
      )
    }

    row.phase = 'EXPIRED'
    return Promise.resolve()
  }

  /**
   * 경과 시간으로 상태를 만든다. **목업도 `parseNftMintResponse` 를 거친다** (코드 규칙 3).
   */
  private read(userId: string): NftMint {
    if (SEED_STATUS !== null) return this.seeded()

    const mint = this.mints.get(userId)
    if (mint === undefined) return this.empty()

    const { status, tokenId, txHash } = this.derive(mint)

    return mapNftMint(
      parseNftMintResponse({
        mintId: mint.mintId,
        status,
        imageCid: status === 'MINTING' || status === 'MINTED' ? MOCK_CID : null,
        tokenId,
        txHash,
        decideExpiresAt:
          status === 'DECIDING'
            ? new Date(mint.startedAt + GENERATING_MS + DECIDE_WINDOW_MS).toISOString()
            : null,
        createdAt: new Date(mint.startedAt).toISOString(),
      }),
    )
  }

  /**
   * 한 줄의 현재 상태.
   *
   * 🔴 **`MINTING` 이후는 시간으로 되돌아가지 않는다.** 되돌릴 수 없는 구간에 들어간
   * 발행이 30분 경계를 지났다고 `EXPIRED` 가 되면 안 된다 (ADR-0014 §결과).
   */
  private derive(mint: MockMint): {
    status: NftMintStatus
    tokenId: string | null
    txHash: string | null
  } {
    if (mint.phase === 'EXPIRED') return { status: 'EXPIRED', tokenId: null, txHash: null }

    if (mint.phase === 'MINTING') {
      // 서명이 없으면 워커가 집지 않는다 — 전송이 시작되지 않는 구간이다.
      if (mint.signedAt === undefined) {
        return { status: 'MINTING', tokenId: null, txHash: null }
      }
      const txHash = `0x${mint.mintId.padStart(64, '7')}`
      if (Date.now() - mint.signedAt < CONFIRM_MS) {
        // 전송은 나갔고 인덱서가 아직 반영하지 않았다. `tokenId` 가 `null` 인 정상 구간이다.
        return { status: 'MINTING', tokenId: null, txHash }
      }
      return { status: 'MINTED', tokenId: mint.tokenId ?? null, txHash }
    }

    const elapsed = Date.now() - mint.startedAt
    if (elapsed >= GENERATING_MS + DECIDE_WINDOW_MS) {
      return { status: 'EXPIRED', tokenId: null, txHash: null }
    }
    if (elapsed >= GENERATING_MS) return { status: 'DECIDING', tokenId: null, txHash: null }
    return { status: 'GENERATING', tokenId: null, txHash: null }
  }

  /** 발행을 시작한 적이 없다. 오류가 아니라 `status: null` 이다. */
  private empty(): NftMint {
    return mapNftMint(
      parseNftMintResponse({
        mintId: null,
        status: null,
        imageCid: null,
        tokenId: null,
        txHash: null,
        decideExpiresAt: null,
        createdAt: null,
      }),
    )
  }

  private seeded(): NftMint {
    return mapNftMint(
      parseNftMintResponse({
        mintId: '1',
        status: SEED_STATUS,
        imageCid: SEED_STATUS === 'MINTED' || SEED_STATUS === 'MINTING' ? MOCK_CID : null,
        tokenId: SEED_STATUS === 'MINTED' ? '1' : null,
        txHash: null,
        decideExpiresAt:
          SEED_STATUS === 'DECIDING'
            ? new Date(Date.now() + DECIDE_WINDOW_MS).toISOString()
            : null,
        createdAt: new Date().toISOString(),
      }),
    )
  }
}

