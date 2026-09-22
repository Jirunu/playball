import { NFT_MINT_STATUSES, type NftMintStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import {
  GENDER_FIELD_NAME,
  PHOTO_FIELD_NAME,
  type Eip712Field,
  type MintCardSigningDocument,
  type MintResult,
  type NftCardGender,
  type NftMint,
  type NftMintResponse,
  type SubmitSignatureRequest,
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
 *
 * 🔴 **`gender` 를 같이 싣는다** (S15P21A503-875). 응원 구단(`team_key`)과 달리 서버가 채울
 * 정본이 없어서다 — `users` 에 성별 칼럼이 없다. 이 값이 빠지면 BE 가 GPU 를 부를 수 없다.
 */
export async function uploadPhoto(
  userId: string,
  file: File,
  gender: NftCardGender,
): Promise<NftMint> {
  const body = new FormData()
  body.append(PHOTO_FIELD_NAME, file)
  body.append(GENDER_FIELD_NAME, gender)

  const data = await apiRequest<unknown>(nftMintsBase(userId), { method: 'POST', body })
  return mapNftMint(parseNftMintResponse(data))
}

/* ── 결정 화면 (S15P21A503-767) ── */

/**
 * EIP-712 타입 정의 한 묶음. **항목을 고르거나 버리지 않는다** — 지갑에 그대로 넘긴다.
 *
 * `EIP712Domain` 이 없다고 여기서 막지 않는다. 그 판단은 서명 함수의 몫이다
 * (베팅·수령·인출과 같은 규칙).
 */
function parseTypes(value: unknown): Record<string, Eip712Field[]> {
  if (!isRecord(value)) throw new TypeError('서명 문서 형식이 올바르지 않습니다.')

  const types: Record<string, Eip712Field[]> = {}
  for (const [typeName, fields] of Object.entries(value)) {
    if (!Array.isArray(fields)) throw new TypeError('서명 문서 형식이 올바르지 않습니다.')

    types[typeName] = fields.map((field) => {
      if (!isRecord(field) || typeof field.name !== 'string' || typeof field.type !== 'string') {
        throw new TypeError('서명 문서 형식이 올바르지 않습니다.')
      }
      return { name: field.name, type: field.type }
    })
  }

  // 주 타입이 없으면 지갑이 서명할 대상이 없다.
  if (types.MintCard === undefined) {
    throw new TypeError('서명 문서에 MintCard 타입이 없습니다.')
  }

  return types
}

/**
 * 서명 문서 파서.
 *
 * 🔴 **값을 다듬지 않는다.** 여기서 하는 일은 "받은 그대로 써도 되는 모양인가" 확인뿐이다.
 * `nonce` 를 정규화하거나 `deadline` 을 `Date` 로 바꾸면 서명이 깨진다.
 *
 * 목업 어댑터도 이 파서를 거친다 (코드 규칙 3).
 */
export function parseMintCardSigningDocument(value: unknown): MintCardSigningDocument {
  if (!isRecord(value) || value.primaryType !== 'MintCard' || !isRecord(value.domain)) {
    throw new TypeError('서명 문서 형식이 올바르지 않습니다.')
  }

  const { domain, message } = value
  if (
    typeof domain.name !== 'string' ||
    typeof domain.version !== 'string' ||
    typeof domain.chainId !== 'number' ||
    typeof domain.verifyingContract !== 'string'
  ) {
    throw new TypeError('서명 도메인 형식이 올바르지 않습니다.')
  }

  if (
    !isRecord(message) ||
    typeof message.owner !== 'string' ||
    typeof message.cid !== 'string' ||
    typeof message.nonce !== 'string' ||
    // 유닉스 초 정수다. 문자열로 오면 서명 인코딩이 달라지므로 여기서 막는다.
    typeof message.deadline !== 'number'
  ) {
    throw new TypeError('서명 대상 형식이 올바르지 않습니다.')
  }

  return {
    primaryType: 'MintCard',
    domain: {
      name: domain.name,
      version: domain.version,
      chainId: domain.chainId,
      verifyingContract: domain.verifyingContract,
    },
    types: parseTypes(value.types),
    message: {
      owner: message.owner,
      cid: message.cid,
      nonce: message.nonce,
      deadline: message.deadline,
    },
  }
}

/** 민팅 응답 파서. `spentMileage` 는 큰 정수라 문자열로 받아 정규화한다. */
export function parseMintResult(value: unknown): MintResult {
  if (
    !isRecord(value) ||
    typeof value.cid !== 'string' ||
    (typeof value.spentMileage !== 'string' && typeof value.spentMileage !== 'number')
  ) {
    throw new TypeError('발행 응답 형식이 올바르지 않습니다.')
  }

  return {
    cid: value.cid,
    spentMileage: String(value.spentMileage),
    signingDocument: parseMintCardSigningDocument(value.signingPayload),
  }
}

/**
 * 서명한 문서와 서명값을 제출 본문으로 옮긴다. **변환이 일어나는 유일한 자리다.**
 *
 * 🔴 `deadline` 이 유닉스 초 → ISO 8601 로 바뀐다. 서버가 되돌려 검증하므로 **서명한 그
 * 정수**에서 만들어야 한다. 이 함수를 거치지 않고 지금 시각으로 새로 만들면 복원 주소가
 * 달라져 422 다.
 */
export function toSubmitSignatureRequest(
  document: MintCardSigningDocument,
  signature: string,
): SubmitSignatureRequest {
  return {
    nonce: document.message.nonce,
    deadline: new Date(document.message.deadline * 1000).toISOString(),
    signature,
  }
}

/**
 * 결정 대기 중인 생성 결과 이미지를 읽는다. `<img src>` 에 그대로 넣는 data URI 다.
 *
 * **fetch 로 받아 blob 으로 만들지 않는다** — BE 가 그러라고 data URI 로 준다.
 * 조회라서 `AbortSignal` 을 받는다. 민팅이 확정되면 이미지가 비워져 404 다.
 */
export async function fetchGeneratedImage(
  userId: string,
  mintId: string,
  signal?: AbortSignal,
): Promise<string> {
  const data = await apiRequest<unknown>(
    `${nftMintsBase(userId)}/${encodeURIComponent(mintId)}/generated-image`,
    { signal },
  )
  if (!isRecord(data) || typeof data.image !== 'string' || data.image === '') {
    throw new TypeError('생성 결과 이미지 응답 형식이 올바르지 않습니다.')
  }
  return data.image
}

/**
 * 🔴 **되돌릴 수 없는 호출이다.** 성공하면 마일리지가 빠지고 이미지가 IPFS 에 영구히
 * 올라간다. 부르기 전에 사용자 동의를 받아야 한다.
 *
 * 여기서 체인 전송이 일어나지 않는다 — 돌아온 문서에 서명해 `submitSignature` 로
 * 제출해야 워커가 집는다.
 *
 * `AbortSignal` 을 받지 않는다. 끊어도 차감이 취소되지 않아, 실제로 빠진 마일리지를
 * 사용자에게 못 알려주는 상태가 된다 (코드 규칙 9).
 */
export async function mint(userId: string, mintId: string): Promise<MintResult> {
  const data = await apiRequest<unknown>(
    `${nftMintsBase(userId)}/${encodeURIComponent(mintId)}/mint`,
    { method: 'POST' },
  )
  return parseMintResult(data)
}

/**
 * 서명을 제출한다. **이것이 성공해야 워커가 체인 전송을 시작한다** — 관문을 지난 행이라도
 * 서명이 없으면 집지 않는다.
 *
 * 서명은 덮어쓸 수 없다. 두 번 보내면 409 다.
 */
export async function submitSignature(
  userId: string,
  mintId: string,
  request: SubmitSignatureRequest,
): Promise<NftMint> {
  const data = await apiRequest<unknown>(
    `${nftMintsBase(userId)}/${encodeURIComponent(mintId)}/signature`,
    { method: 'POST', body: request },
  )
  return mapNftMint(parseNftMintResponse(data))
}

/**
 * 생성 결과를 지금 폐기한다. 만료 배치가 30분 뒤 하는 일을 사용자가 당겨서 하는 것이다.
 *
 * BE 에 엔드포인트가 있다 — `S15P21A503-852` 가 `DELETE :mintId` 로 붙였다
 * (`be/src/modules/nft/nft-mints.controller.ts`). 계약 초안은
 * `fe/docs/api/nft-mints-discard.md` 에 있고, **그 문서의 "BE 에 아직 없다" 전제는 낡았다.**
 *
 * `DECIDING` 이 아니면 409 다. 폐기하지 못해도 사용자가 갇히지는 않는다 — 30분이 지나면
 * 자동으로 `EXPIRED` 가 된다.
 */
export async function discard(userId: string, mintId: string): Promise<void> {
  await apiRequest<void>(`${nftMintsBase(userId)}/${encodeURIComponent(mintId)}`, {
    method: 'DELETE',
  })
}
