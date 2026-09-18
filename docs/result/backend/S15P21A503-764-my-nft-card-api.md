# S15P21A503-764 — 내 NFT 카드 조회 API

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-764](https://ssafy.atlassian.net/browse/S15P21A503-764) |
| 브랜치 | `feature/S15P21A503-764-my-nft-card-api` |
| 계획서 | [`S15P21A503-764-my-nft-card-api.md`](../../plan/backend/S15P21A503-764-my-nft-card-api.md) |
| 결과 | **읽기 엔드포인트 2개를 열었다.** 발행 현재 상태 하나와 생성 결과 이미지 하나. 스키마·워커·기존 쓰기 경로를 건드리지 않았다 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

| 용어 | 뜻 |
|---|---|
| **발행 행** (`nft_mints`) | 사용자가 사진을 올린 순간 만들어지는 줄. 이미지 생성 → 결정 → 민팅 → 완료가 이 한 줄의 상태 변화다 |
| **관문** | 마일리지를 차감하고 `imageCid` 를 적는 트랜잭션. **여기를 지나면 되돌릴 수 없다** |
| **`imageCid`** | IPFS 에 올라간 이미지 주소. 채워지는 순간 그 사용자의 발행이 **DB 레벨에서 잠긴다** (부분 유니크 인덱스) |
| **응답 봉투** | 모든 응답을 `{ success, data }` 로 감싸는 전역 인터셉터. 예외가 없다 — 이 문서의 §2-2 가 이것 때문에 갈렸다 |
| **`Bytes` 컬럼** | `sourceImage`(얼굴 원본)·`generatedImage`(AI 결과). 수 MB 다 |

발행 상태 6값:

```text
GENERATING → DECIDING → MINTING → MINTED
                ↓            ↓
             EXPIRED       FAILED
```

`null` 은 이 여섯에 없다. **"발행을 시작한 적이 없다"** 를 뜻하고, 행이 없는 것이다.

## 1. 구조 — 무엇이 어디에 생겼는가

```text
be/src/modules/nft/
├── nft-mints.controller.ts          ← @Get('status') · @Get(':mintId/generated-image') 추가
├── nft-mints.service.ts             ← findStatus() · loadGeneratedImage() · toStatusDto() 추가
├── nft-mints.service.spec.ts        ← 조회 describe 2개 추가 (기존 makeService 도 고쳤다)
└── dto/
    ├── nft-mint-status.response.dto.ts   🆕
    ├── generated-image.response.dto.ts   🆕
    └── nft-mint-id.param.dto.ts          🆕  계획에 없던 것 (§3-4)

be/test/
└── nft-mint-status.e2e-spec.ts      🆕  12 케이스

docs/
└── api_convention.md                ← §6 상태 표에 NFT_MINT_STATUSES 한 줄 추가
```

**건드리지 않은 것**: `schema.prisma` · 마이그레이션 · `nft.module.ts` · `nft-expiry.*` ·
기존 `mint()` 경로. 읽기만 더했다.

### 1-1. 엔드포인트 둘

| | 경로 | 언제 부르나 | 이미지 |
|---|---|---|---|
| 상태 | `GET /api/v1/users/{userId}/nft-mints/status` | **수 초마다 폴링** | ❌ |
| 이미지 | `GET /api/v1/users/{userId}/nft-mints/{mintId}/generated-image` | 결정 화면 진입 시 **1회** | ✅ base64 |

**이 분리가 이 티켓의 설계 전부다.** 붙여 두면 폴링마다 수 MB 가 나가고, 나누면 그 문제가 사라진다.

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. `findStatus()` — 우선순위가 곧 규칙이다

```text
① imageCid 가 있는 행          → 있으면 여기서 끝. 뒤를 묻지 않는다
② GENERATING · DECIDING 중 최신
③ 그 밖의 최신 (FAILED · EXPIRED 이력)
④ 없으면 status = null
```

🔴 **① 이 ② 보다 먼저인 것이 핵심이다.** 관문을 지난 행이 있으면 그 사용자는 이미 마일리지를
냈고 재발행이 잠겨 있다. 나중에 만들어진 행이 있더라도 화면이 보여줘야 할 것은 그 잠긴 발행이다.

①은 부분 유니크 인덱스(`nft_mints_user_pinned_unique`)를 그대로 타므로 **가장 흔한 경로가
가장 싸다.** 앞에서 걸리면 뒤 질의는 실행되지 않는다 — 유닛 테스트가 `findFirst` 호출 횟수로
그것을 고정한다.

**`decideExpiresAt` 은 남은 초가 아니라 만료 시각이다.**

```ts
row.status === DECIDING
  ? new Date(row.createdAt.getTime() + this.decideMinutes * MS_PER_MINUTE).toISOString()
  : null
```

남은 초를 주면 응답 지연과 시계 차이로 화면 카운트다운이 튄다. 그리고 이 식은
`NftExpiryService` 의 폐기 기준(`createdAt < now − NFT_DECIDE_MINUTES`)과 **같은 식**이다 —
서로 다른 식을 쓰면 화면은 아직 남았다고 하는데 배치는 이미 지웠다는 상태가 생긴다.
그래서 서비스가 `NFT_DECIDE_MINUTES` 를 직접 읽는다(생성자에 `ConfigService` 추가).

### 2-2. 🔴 이미지가 바이너리가 아닌 이유 — 계획이 여기서 한 번 깨졌다

처음 계획은 `image/png` 바이너리였다. **불가능하다는 것을 구현 전에 확인하고 고쳤다.**

`response.interceptor.ts` 는 전역이고 예외가 없다.

```ts
const parsed = JSON.parse(JSON.stringify(value, (_k, v) =>
  typeof v === 'bigint' ? v.toString() : v));
return { success: true, data: parsed };
```

`Buffer` 를 돌려주면 `{"type":"Buffer","data":[137,80,…]}` 가 봉투 안에 박힌다.
**이미지가 아니라 숫자 배열이 나간다.** 빠져나가는 길은 둘인데 둘 다 비싸다.

| 우회 | 비용 |
|---|---|
| `@Res()` 로 raw 응답에 직접 쓴다 | 인터셉터뿐 아니라 `AllExceptionsFilter` 계약에서도 빠진다 |
| 인터셉터에 봉투 예외를 판다 | **저장소 전체의 응답 계약에 구멍**을 내는 변경. SP 2 짜리 조회 티켓이 할 일이 아니다 |

저장소에 바이너리 응답 선례가 **하나도 없다**(`grep -r "StreamableFile\|@Res()"` → 0건).
첫 사례를 만들 값이 없다.

그래서 **엔드포인트는 나누되 본문은 봉투 안의 data URI** 로 갔다. data URI 를 원래 기각한
이유가 *"폴링마다 수 MB"* 였는데, 엔드포인트를 나누면 그 이유가 사라진다.

```ts
const base64 = Buffer.from(row.generatedImage).toString('base64');
return { image: `data:image/png;base64,${base64}` };
```

감수하는 것: base64 라 약 33% 크고 브라우저 캐시를 못 쓴다. **한 번만 부르는 화면**이라 값이 작다.

### 2-3. 🔴 `Bytes` 가 새는 경로가 둘이었다

완료 기준이 가리킨 것은 상태 조회지만, 이미지 조회도 위험하다.

```ts
// 상태 — Bytes 를 아예 안 읽는다
const STATUS_SELECT = { id, status, imageCid, tokenId, txHash, createdAt };

// 이미지 — generatedImage 만. sourceImage(얼굴 원본)를 같이 읽지 않는다
select: { userId: true, generatedImage: true }
```

Prisma 는 `select` 가 없으면 **모든 컬럼**을 가져온다. 상태 조회에서 새면 한 번이 아니라
**수 초마다** 나간다.

### 2-4. 404 를 셋으로 가르지 않는다

이미지 조회의 실패 셋 — **없는 행 · 남의 행 · 이미 비워진 이미지** — 을 전부 같은 404 로 모았다.

```ts
if (row === null || row.userId !== userId || row.generatedImage === null) {
  throw new AppException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND,
    '볼 수 있는 생성 결과가 없습니다.');
}
```

가르면 **남의 발행이 어느 단계인지가 응답 코드로 새어 나간다.** 기존 `loadForMint` 가
*"남의 행과 없는 행은 같은 404"* 로 정한 규약을 한 칸 넓힌 것이다.

경로의 `userId` 는 `SelfOnlyGuard` 가 **403** 으로 막는다(다른 축이다). `mintId` 는 가드가
보지 않으므로 서비스가 세션 값으로 대조한다.

### 2-5. 경로 파라미터 검증 — 계획에 없던 파일

`BigInt('abc')` 는 `SyntaxError` 를 던진다. 그대로 서비스에 넘기면 **400 이어야 할 것이 500 이 된다.**
저장소의 확립된 대응은 경로 DTO + 전역 `ValidationPipe` 다.

```ts
@Matches(/^[1-9]\d*$/)  mintId!: string;   // 형식
export function toNftMintId(rawId: string): bigint {
  const id = BigInt(rawId);
  if (id > MAX_BIGINT) throw new AppException(ERROR_CODES.NOT_FOUND, 404, …);
  return id;
}
```

두 겹인 이유: 정규식은 **형식만** 본다. `99999999999999999999` 는 형식이 멀쩡하고 `BigInt`
변환도 성공하는데 `BIGINT` 범위를 넘어 **드라이버가 던져 500 이 된다.** 자릿수로는 정확히
막을 수 없다 — 19자리 `9223372036854775808` 도 넘친다. 400 이 아니라 404 인 것은
`bigint-range.ts` 의 응답 코드 표가 정한 것이고, 담을 수 없는 값은 **가리킬 줄이 없다**는 뜻이라
조회 실패와 결론이 같다.

🔴 **DTO 에 `userId` 칸을 함께 선언해야 한다.** 전역 파이프가 `forbidNonWhitelisted: true` 라,
경로에 있는 `userId` 를 선언하지 않으면 **정상 요청이 400 이 된다.** 값은 쓰지 않는다 —
화이트리스트를 통과시키려고 두는 칸이고, `WithdrawalIdParamDto` 가 같은 이유로 같은 칸을 둔다.

### 2-6. 라우트 선언 순서

`@Get('status')` 를 `@Get(':mintId/generated-image')` **앞에** 뒀다. 지금은 `:mintId` 계열이
서로 다른 모양이라 충돌이 없지만, 나중에 `@Get(':mintId')` 가 생기면 `status` 가 그쪽으로 잡힌다.
순서를 먼저 잡아 두는 비용이 0 이다. e2e 가 `GET …/nft-mints/status` 의 200 을 고정한다.

## 3. 검증 결과

전부 실제로 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ Done (packages/shared · be · fe) |
| `pnpm typecheck` | ✅ Done (4개 프로젝트) |
| `pnpm depcruise` | ✅ **0 violations** (403 modules, 1721 dependencies) |
| `pnpm test` — shared | ✅ 7 suites / **98 passed** |
| `pnpm test` — BE 단위 | ✅ 78 suites / **1716 passed** |
| `pnpm test` — e2e | ✅ 49 suites / **992 passed** (5 skipped) |

### 3-1. 이 티켓이 새로 고정한 것

**단위** (`nft-mints.service.spec.ts`, 13 케이스 추가)

- 이력이 없으면 `status: null`
- 🔴 핀된 행이 있으면 뒤 질의를 **부르지 않는다** (`findFirst` 호출 1회)
- 핀 없음 → 진행 중 행 (2회) / 둘 다 없음 → 최신 이력 (3회)
- 🔴 `select` 에 `generatedImage`·`sourceImage` 가 없다
- `DECIDING` 만 만료 시각이 있고 그 값이 `createdAt + 30분`
- `tokenId` 9007199254740993n → `"9007199254740993"` (number 였으면 …992 로 내려앉는다)
- 없는 행 · 남의 행 · 비워진 이미지가 **전부 같은 404**

**e2e** (`nft-mint-status.e2e-spec.ts`, 12 케이스) — 목으로는 볼 수 없는 것

| 본 것 | 왜 유닛으로 안 되나 |
|---|---|
| 🔴 응답 JSON 에 바이트가 없다 | 목은 `select` 를 **해석하지 않는다.** 유닛은 인자를 봤을 뿐 Prisma 가 지켰는지는 못 봤다 |
| 응답이 봉투에 담긴다 | 인터셉터가 목 밖에 있다 |
| data URI 를 디코드하면 원본 바이트와 같다 | 직렬화 전 구간을 통과해야 확인된다 |
| 토큰 없음 401 · 남의 `userId` 403 | 전역 가드는 목 밖이다 |
| `GET …/nft-mints/status` 가 200 | 라우트 등록 순서는 런타임 동작이다 |
| `mintId=abc` → 400 / `999…9`(20자리) → 404 | 전역 파이프가 목 밖이다. **둘 다 500 이 나기 쉬운 자리다** |

### 3-2. 실행하지 못한 검증

- **실제 AI 생성 이미지로 돌려보지 않았다.** `nft_mints` 행을 만드는 경로(-758)와 이미지를
  채우는 워커(-759)가 아직 없어서, e2e 는 8바이트 PNG 시그니처를 직접 심어 검사했다.
  **수 MB 이미지의 base64 응답 크기·지연은 측정하지 못했다** (§4-2).
- **FE 와 맞춰 보지 않았다.** -766/-767/-768(임지영)이 아직 시작 전이다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 기존 `POST :mintId/mint` 는 `mintId` 를 검증하지 않는다 — 고치지 않았다

-760 이 만든 발행 엔드포인트는 `@Param('mintId') mintId: string` 로 받아 `BigInt(mintId)` 를
바로 부른다. **Swagger 는 400 VALIDATION_FAILED 를 문서화하고 있지만 실제로는 나오지 않는다** —
`BigInt('abc')` 가 `SyntaxError` 로 500 이 되고, `BIGINT` 범위를 넘는 값도 500 이다.

**이 티켓에서 고치지 않았다.** 요청 범위 밖이고 이미 머지·배포된 경로의 응답 코드가 바뀐다
(CLAUDE.md §2-3). 고치는 것은 `@Param() params: NftMintIdParamDto` + `toNftMintId()` 로
바꾸는 2줄이고, **이 티켓이 그 도구를 이미 만들어 뒀다.** 별도 티켓으로 처리할지 판단이 필요하다.

### 4-2. 큰 이미지의 base64 응답 크기를 재지 못했다

생성 결과 크기 상한을 정하는 것은 -758 이다(업로드·형식 제한). 그때까지 이 엔드포인트는
DB 에 있는 것을 그대로 내린다. **base64 로 약 33% 불어나므로 -758 이 상한을 정할 때 이
엔드포인트를 함께 봐야 한다.**

### 4-3. `EXPIRED` 를 "현재" 로 돌려주는 것이 맞는지 확정되지 않았다

계획서 §7-1 의 열린 질문 그대로다. 만료 이력을 화면이 "결과가 사라졌다" 로 보여줄 수 있어야
한다고 보고 돌려주게 했는데, -766 이 그것을 "없음" 과 같게 취급한다면 규칙 ③ 에서 빼는 편이
단순하다. **FE 착수 전에 정하면 서버 변경은 조건 한 줄이다.**

### 4-4. `packages/shared` 빌드 산출물이 낡아 있었다 — 저장소 문제는 아니다

작업 시작 시 `pnpm jest src/modules/nft` 가 `NFT_MINT_STATUSES` 를 `undefined` 로 읽어
**기존 `nft-expiry.service.spec.ts` 까지 함께 깨졌다.** 원인은 `packages/shared/dist` 에
`nft-mint.*` 산출물이 없던 것 — -760 에서 소스는 추가됐지만 그 작업을 git worktree 에서 해서
**이 작업 트리의 dist 가 갱신된 적이 없었다.**

`pnpm --filter @app/shared build` 로 해결했다. **커밋에 포함되지 않는다**(`dist` 는 무시 대상).
다른 사람이 같은 증상을 만나면 같은 명령이 답이다.

### 4-5. comment_convention 과 코드가 어긋나 있다 — 보고만 한다

[`docs/comment_convention.md`](../../comment_convention.md) §3 은 *"티켓 번호 나열"* 과
*"미래 티켓 지시"* 를 **금지 패턴**으로 적었다. 그런데 `nft-mints.service.ts` ·
`charge-mint.worker.ts` · `schema.prisma` 를 비롯해 **저장소 전반이 티켓 번호를 달고 있다.**

CLAUDE.md §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿는다"* 와 §2-3 *"주변 코드
스타일에 맞춘다"* 에 따라 **주변 스타일을 따랐다**(이 티켓의 새 파일도 티켓 번호를 단다).
컨벤션 문서를 고칠지는 **팀 합의가 필요한 별개의 일**이라 손대지 않았다.

## 5. 계획서에서 벗어난 것

| 계획 | 실제 | 이유 |
|---|---|---|
| 이미지 = `image/png` 바이너리 | base64 data URI | 전역 봉투가 `Buffer` 를 깨뜨린다 (§2-2). **구현 전에 확인하고 계획서를 고쳤다** |
| 경로 `current` | `status` | api_convention §1 *"행위는 명사화"* — `current` 는 형용사 |
| `BigInt` 를 손으로 변환하지 않는다 | 서비스에서 `.toString()` | 저장소 실제 관행이 그렇다 (`users.service.ts`). 인터셉터에만 맡기면 DTO 선언과 런타임 값이 갈려 캐스트로 타입을 속이게 된다 |
| 파일 6개 | **7개** (`nft-mint-id.param.dto.ts` 추가) | 새 엔드포인트가 잘못된 `mintId` 에 500 을 내지 않게 (§2-5) |

세 번째는 **계획서가 컨벤션 문서만 읽고 쓴 탓에 틀렸던 것**이다. 계획서 §4-3 에 정정 표시를
남겼다.
