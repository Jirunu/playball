# S15P21A503-758 — NFT 카드 이미지 업로드 API 구현 (결과)

- **티켓**: [S15P21A503-758](https://ssafy.atlassian.net/browse/S15P21A503-758) — [BE] NFT 카드 이미지 업로드 API 구현
- **브랜치**: `feature/S15P21A503-758-nft-image-upload-api`
- **계획서**: [`docs/plan/backend/S15P21A503-758-nft-image-upload-api.md`](../../plan/backend/S15P21A503-758-nft-image-upload-api.md)
- **상위 에픽**: [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행

**한 줄 결과** — `POST /api/v1/users/{userId}/nft-mints` 로 사진을 멀티파트로 받아
`nft_mints` 행을 `GENERATING` 으로 만들고 즉시 201 을 돌려준다. 크기·형식은 API 계층이
거르고, **진행 중인 발행이 사용자당 하나인 것은 새 부분 유니크 인덱스가 DB 에서 강제한다.**

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **발행 파이프라인** | 사진 업로드 → AI 생성 → 사용자 결정 → 핀·차감(관문) → 체인 전송 → `tokenId` 기록. 티켓 여러 개에 나뉘어 있고 **이 티켓은 맨 앞 한 칸**이다 |
| **관문** | 되돌릴 수 있는 구간과 없는 구간의 경계. IPFS 핀 + `imageCid` 기록 + 마일리지 차감이 한 트랜잭션으로 일어나는 지점(-760) |
| **부분 유니크 인덱스** | 조건에 맞는 행들 사이에서만 유일성을 강제하는 Postgres 인덱스(`CREATE UNIQUE INDEX … WHERE …`). **Prisma 스키마로 표현할 수 없어** 마이그레이션에 직접 쓴다 |
| **GPU 서버** | 사진을 재생성하는 외부 서버. `ai:8000`(경기 정보)과 **다른 서버**이고 계약은 `docs/ai_api_contract.md` §7 에 있다 |
| **`GENERATING` / `DECIDING`** | 각각 "AI 가 만드는 중" · "결과를 보여주고 사용자의 선택을 기다리는 중(30분)". 상태 6종은 `packages/shared/src/nft-mint.ts` 에 있다 |

### 이 티켓이 파이프라인의 어디인가

```text
 ┌──────────────────────────────────────────────┐
 │ [이 티켓 -758]  POST …/nft-mints  (멀티파트) │  되돌릴 수 있다
 │   → nft_mints 행 = GENERATING, 즉시 201      │
 └──────────────────────────────────────────────┘
                     ↓  (GENERATING 행 자체가 큐다)
   [-759 아직 없음]  워커가 GPU 에 생성 요청 · 폴링
                     → generatedImage 채우고 DECIDING, sourceImage 를 NULL 로
                     ↓
   [-760 완료]  POST …/{mintId}/mint  → 핀 · 차감 🔴 여기부터 되돌릴 수 없다
```

**이 API 는 아무것도 되돌릴 수 없게 만들지 않는다.** 마일리지도 빠지지 않고 IPFS 에도
올라가지 않는다. 행을 지우면 없던 일이 된다.

---

## §1 구조 — 무엇이 어디에 생겼나

```text
be/
├── prisma/
│   ├── schema.prisma                              (수정) status 컬럼에 인덱스 존재를 주석으로
│   └── migrations/
│       └── 20260920090000_nft_mint_active_unique/ (신규) 진행 중 1개 부분 유니크
│           └── migration.sql
├── src/
│   ├── common/errors/codes.ts                     (수정) 에러 코드 3개 추가
│   └── modules/nft/
│       ├── nft-image-upload.ts                    (신규) 크기·형식 제한과 인터셉터
│       ├── nft-mints.controller.ts                (수정) POST 핸들러 추가
│       ├── nft-mints.service.ts                   (수정) startGeneration + 선검사
│       └── nft-mints.service.spec.ts              (수정) 업로드 접수 단위 테스트 8개
└── test/
    ├── nft-image-upload.e2e-spec.ts               (신규) 멀티파트 e2e 12개
    └── db-constraints.integration-spec.ts         (수정) 새 인덱스 검사 2개 + 기존 픽스처 보정
```

새 의존성은 **0개**다. `@types/multer` 도 넣지 않았다(§2-1).

### 요청 한 건이 지나는 길

```text
요청 ─→ ThrottlerGuard ─→ JwtAuthGuard ─→ SelfOnlyGuard ─→ NftImageInterceptor ─→ 핸들러
        (전역, 429)        (전역, 401)     (전역, 403)      (크기·MIME, 400)      (서비스 호출)
```

🔴 **가드가 인터셉터보다 먼저 돈다.** 남의 `userId` 를 찍은 요청은 **파일을 읽기도 전에**
403 으로 끝난다 — 인증 없는 요청이 5MB 를 서버에 올리지 못한다.

### 두 개의 부분 유니크 인덱스 — 축이 다르다

| 인덱스 | 조건 | 막는 것 | 만든 티켓 |
|---|---|---|---|
| `nft_mints_user_pinned_unique` | `WHERE imageCid IS NOT NULL` | 두 번째 **민팅** | -715 |
| `nft_mints_user_active_unique` | `WHERE status IN ('GENERATING','DECIDING')` | 두 번째 **진행 중 업로드** | **-758 (이번)** |

`FAILED`·`EXPIRED` 는 둘 다의 조건 밖이다 — 생성이 실패하거나 30분이 지난 사용자는
**다시 올릴 수 있다.** ADR-0014 가 대안 F(`userId @unique`)를 기각하며 정한 것을 그대로 지킨다.

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `nft-image-upload.ts` — 멀티파트로 받기로 한 결정이 여기 있다

**JSON 본문에 base64 로 받지 않았다.** Express 의 본문 한도가 100KB 라서 사진을 넣으려면
`bootstrap.ts` 에서 **전역으로** 한도를 풀어야 하고, 그러면 저장소의 모든 JSON 엔드포인트가
같이 커진다. 멀티파트는 이 라우트에만 한도를 걸고 **초과분을 스트림 도중에 끊는다.**

```ts
export const NFT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;          // 5 MiB
export const NFT_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg'] as const;
```

세 가지가 이 파일에 모여 있다.

**① 새 의존성 0개.** `FileInterceptor` 는 이미 직접 의존성인 `@nestjs/platform-express` 가
주고, multer 2.2.0 이 그 안에 들어 있다. `@types/multer` 를 깔지 않으려고 핸들러가 받는
파일을 **실제로 쓰는 세 칸만** 로컬 인터페이스로 선언했다.

```ts
export interface UploadedImage { mimetype: string; size: number; buffer: Buffer }
```

**② 형식을 두 번 본다.**

| 어디 | 무엇으로 | 왜 |
|---|---|---|
| `fileFilter` | `Content-Type` 헤더 | **스트림을 읽기 전에** 끊을 수 있는 유일한 자리 |
| `assertImageBytes` | 파일 앞 3~4바이트(매직바이트) | 🔴 헤더는 클라이언트가 지어낸 문자열이다. 그것만 믿으면 `image/png` 라고 적힌 **아무 파일이나 통과한다** |

**③ 413 을 우리 코드로 바꾼다.** 크기 초과에 대해 Nest 가 던지는 것은
`PayloadTooLargeException`(413)인데, **전역 필터의 `STATUS_FALLBACK_CODE` 에 413 이 없다.**
그대로 두면 사용자 잘못인 요청이 `INTERNAL_ERROR` 로 나가고 화면은 "사진이 너무 큽니다" 를
말할 근거를 잃는다. 그래서 `FileInterceptor` 를 감싼다.

```ts
@Injectable()
export class NftImageInterceptor extends BaseImageInterceptor {
  async intercept(context, next) {
    try { return (await super.intercept(context, next)) as Observable<unknown>; }
    catch (cause) {
      if (cause instanceof PayloadTooLargeException) { throw /* NFT_IMAGE_TOO_LARGE, 400 */; }
      throw cause;
    }
  }
}
```

413·415 를 새로 쓰지 않은 이유는 `api_convention.md` §2 의 상태 코드 표에 그 둘이 없어서다 —
형식·크기 위반은 400 이다.

### 2-2. `nft-mints.controller.ts` — 핸들러 하나

```ts
@Post()
@UseInterceptors(NftImageInterceptor)
@ApiConsumes('multipart/form-data')
async upload(@CurrentUser() user, @UploadedFile() file: UploadedImage | undefined)
```

- 경로는 `POST /api/v1/users/{userId}/nft-mints` 다. 기존 컨트롤러(`users/:userId/nft-mints`)에
  얹었으므로 **소유권 검사는 전역 `SelfOnlyGuard` 가 하던 대로** 한다.
- 응답은 **`NftMintStatusResponseDto` 를 그대로 재사용**한다. 업로드 직후 화면이 하는 일이
  폴링이고 폴링이 읽는 것이 이 DTO 라, 모양이 같으면 FE 가 응답 타입을 하나만 알면 된다.
- **파일 칸이 빈 요청은 여기서 막는다.** multer 에게는 "파일이 없는 멀티파트" 가 정상이고,
  본문 DTO 가 없어 전역 `ValidationPipe` 도 돌지 않는다. 코드는 파이프가 내는 것과 같은
  `VALIDATION_FAILED` 로 맞췄다.

### 2-3. `nft-mints.service.ts` — `startGeneration`

```ts
assertImageBytes(image);        // ① 내용이 정말 PNG·JPEG 인가
await this.assertCanStart(userId);  // ② 선검사 (편의 장치)
try {
  const created = await this.prisma.nftMint.create({
    data: { userId, sourceImage: new Uint8Array(image), status: GENERATING },
    select: STATUS_SELECT,      // 🔴 방금 넣은 5MB 를 되받지 않는다
  });
  return this.toStatusDto(created);
} catch (cause) { throw this.toStartError(cause); }   // ③ P2002 → 409
```

**🔴 여기서 GPU 를 부르지 않는다.** 생성은 수십 초가 걸려 요청 핸들러 안에서 끝낼 수 없고,
EC2 는 80·443 인바운드가 막혀 있어 콜백도 못 받는다(ADR-0014 §맥락 ④). 부르고 싶어도 부를 수
없기도 하다 — **`job_id` 를 담을 칸이 `nft_mints` 에 없어서** 여기서 `POST /nft/generate` 를
불러 봐야 그 작업을 되짚을 방법이 없다. `GENERATING` 행 자체가 큐이고, 시작 요청과 폴링은
-759 워커가 한다.

**②와 ③이 같은 일을 두 번 하는 것처럼 보이지만 역할이 다르다.**

| | 역할 | 막는 것 |
|---|---|---|
| ② 선검사 | **편의 장치** | 5MB 를 받아 놓고 거절하는 낭비 |
| ③ 유니크 위반 → 409 | **보증** | 선검사와 INSERT 사이에 끼어든 동시 요청 |

기존 `loadForMint`(-760)가 쓰는 구조와 같다. ②가 통과해도 ③이 막을 수 있고, 둘은 **같은
응답**(`NFT_MINT_IN_PROGRESS`)이 된다 — 사용자에게는 같은 상황이다.

`new Uint8Array(image)` 로 복사가 한 번 일어난다. `Buffer` 는 `Uint8Array<ArrayBufferLike>`
이고 Prisma 의 `Bytes` 는 `Uint8Array<ArrayBuffer>` 라 그대로 대입되지 않는다.

### 2-4. 에러 코드 3개

| 코드 | 상태 | 언제 | 화면이 할 일 |
|---|---|---|---|
| `NFT_MINT_IN_PROGRESS` | 409 | 진행 중인 발행이 있다 | **진행 중 화면으로 보낸다** — 잃은 것이 없다 |
| `NFT_ALREADY_MINTED` (기존) | 409 | 이미 발행을 마쳤다 | **발행 버튼을 없앤다** — 기회를 다 썼다 |
| `NFT_IMAGE_TOO_LARGE` | 400 | 5 MiB 초과 | `details.maxBytes` 로 안내 |
| `NFT_IMAGE_UNSUPPORTED_TYPE` | 400 | PNG·JPEG 가 아니다 | 다른 사진을 고르게 한다 |

🔴 **앞의 둘을 하나로 뭉치지 않았다.** 같은 409 지만 화면이 해야 할 일이 반대다.

### 2-5. 기존 테스트 하나를 고쳤다 — 숨기지 않고 적는다

`db-constraints.integration-spec.ts`(-715)의 픽스처가 **핀 전 행들을 전부 `'DECIDING'`
으로** 넣고 있었다. 새 인덱스가 그것을 막아 2건이 깨졌다.

고친 방식은 **단언을 바꾸는 것이 아니라 픽스처를 현실에 맞추는 것**이다.

- 쌓아 두는 이력은 `FAILED`·`EXPIRED` 로 — 진행 중은 이제 하나다
- 핀된 행은 `MINTED` 로 — 관문이 `imageCid` 기록과 `MINTING` 전이를 한 트랜잭션에서 하므로
  **`imageCid` 가 있는데 `DECIDING` 인 행은 현실에 없다.** 예전 픽스처 쪽이 실제와 달랐다

원래 단언("핀된 행은 하나뿐")은 그대로 살아 있고, 새 인덱스에 대한 검사 2건을 같은 자리에
더했다. DB 제약의 정본은 이 파일이라고 보고, e2e 에서는 같은 것을 중복해 보지 않는다.

---

## §3 검증 결과

전부 이 브랜치에서 실제로 돌린 것이다.

| 명령 | 결과 |
|---|---|
| `npx jest src/modules/nft` | ✅ 4 suites / **90 tests** 통과 |
| `pnpm --filter be test` (단위 전체) | ✅ 81 suites / **1805 tests** 통과 |
| `pnpm --filter be test:e2e` (e2e 전체) | ✅ 53 suites / **1042 통과**, 44 skipped, 1 todo |
| `pnpm lint` | ✅ Done (be · shared · fe) |
| `pnpm typecheck` | ✅ Done (be · shared · fe · contracts) |
| `pnpm --filter be build` | ✅ `nest build` 통과 |
| `pnpm depcruise` | ✅ 위반 없음 (414 modules, 1788 dependencies) |
| `node prisma/db-sync.mts .env.test` | ✅ 새 마이그레이션이 테스트 DB 에 적용됨 |
| `prisma migrate diff … --exit-code` | ✅ `No difference detected` (CI 의 드리프트 게이트와 같은 명령) |

### 새로 넣은 검사가 무엇을 지키는가

**단위 8건** (`nft-mints.service.spec.ts`) — `GENERATING` 행 생성 · JPEG 수용 ·
**헤더가 아니라 시그니처로 형식 판정** · 두 거절이 갈리는 것 · **선검사를 통과해도 P2002 면
같은 409** · P2002 아닌 오류는 그대로 올림 · 조회와 INSERT 양쪽에 `Bytes` 미선택.

**e2e 12건** (`nft-image-upload.e2e-spec.ts`) — 멀티파트 201 과 **DB 에 들어간 바이트가 보낸
것과 같은지** · 응답에 바이트가 안 실리는지 · 파일 없음 400 · **크기 초과가 500 이 아니라
400 인지** · 형식 위반(헤더/내용) 400 · 진행 중 409 · 이미 발행 409 · 끝난 이력이 재시도를
막지 않는지 · 401 · 403.

**DB 제약 2건** (`db-constraints.integration-spec.ts`) — 앱을 우회한 raw SQL 로 진행 중 둘이
거절되는지, `FAILED`·`EXPIRED` 가 그것을 막지 않는지.

### 돌리지 않은 것

- **수동 테스트** — 화면이 없다. FE 업로드 화면은 -766 이고, 이 API 를 실제로 태워 보는
  것은 **-759 가 붙어야** 의미가 생긴다(지금은 `GENERATING` 에서 멈춘다). 그래서 검증을
  e2e 로 대신했다 — 멀티파트 파싱 · 봉투 · 가드 · DB 반영까지 실제 앱과 실 DB 로 본다.
- **`pnpm fe:build`** — FE 를 건드리지 않았다.
- **CHAIN_E2E 실어댑터 스펙 5개** — 환경변수가 없어 e2e 실행에서 skip 됐다(이 티켓 이전부터
  같은 상태이고, 체인 경계는 이 티켓의 변경 범위 밖이다).

---

## §4 완료 기준 대조

| 완료 기준 | 상태 | 근거 |
|---|---|---|
| 사진을 받아 `nft_mints` 행을 `GENERATING` 으로 만들고 즉시 응답 | ✅ | `startGeneration` · e2e "PNG 를 올리면 201" |
| 상태 상수와 전이 규칙을 코드에 정의 | ⚠️ **-760 이 이미 채웠다** | `packages/shared/src/nft-mint.ts` 가 6값 + 전이 다이어그램을 갖고 있고 이 티켓은 그것을 쓰기만 한다. 아래 설명 |
| 이미 진행 중이거나 발행을 마친 사용자는 거절 | ✅ | 선검사 + **부분 유니크 인덱스**. 코드 둘로 갈라 화면이 다르게 행동할 수 있게 했다 |
| 업로드 크기·형식 제한을 API 계층에서 | ✅ | multer `limits.fileSize` + `fileFilter` + 매직바이트 |

### 두 번째 기준에 대한 설명

티켓 본문의 *"스키마 주석의 5값은 잠정이다"* 는 **이미 해소된 상태**였다. -760 이
`NFT_MINT_STATUSES` 6값(`EXPIRED` 포함)을 `@app/shared` 에 정의하고 전이 다이어그램·되돌림
가능 여부 표까지 붙였으며, NFT 서비스들이 문자열 리터럴 대신 그 상수를 쓴다.

**전이 규칙 표(`Record<status, status[]>`)는 만들지 않기로 사용자와 합의했다.** 실제 전이
강제는 각 서비스의 `where` 절(`updateMany` 의 조건절)이 하고 있어서, 아무도 읽지 않는 표를
더하면 실제 규칙과 어긋날 때 **표가 코드를 배신하는 쪽**이 되기 때문이다.

---

## §5 아직 안 끝난 것 · 남은 위험

### 🔴 이 API 만으로는 화면이 돌지 않는다

**-759(생성 결과 수신 워커)가 없으면 행은 `GENERATING` 에서 멈춘 채로 있다.** GPU 에 요청을
보내는 코드도, 결과를 받아 `DECIDING` 으로 옮기는 코드도 아직 없다.

> ⚠️ **그 행을 청소하는 주체가 지금 아무도 없다.** 만료 배치는 `DECIDING` 만 건드리므로
> (`nft-expiry.service.ts`, ADR-0014 §결과) `GENERATING` 행은 30분이 지나도 그대로 남고,
> **`sourceImage`(얼굴 사진)를 계속 들고 있다.** 실패·타임아웃 처리는 -759 의 자리다
> (AI 계약 §7-4 의 180초 상한). 그때까지는 파기 시점이 ADR-0014 의 의도보다 늦다.
>
> 🔴 **그 행이 남아 있는 동안 그 사용자는 새 업로드를 못 한다** — 새 인덱스가 `GENERATING`
> 을 조건에 넣고 있어서다. -759 가 붙기 전까지 이 API 는 사용자당 **사실상 한 번**만 된다.

### 마이그레이션 — 배포 경로와 실패 시 대처

**어떻게 적용되나.** BE CD 가 백엔드 컨테이너를 교체하기 **전에** 일회성 마이그레이션
컨테이너를 돌린다 (`infra/deploy/deploy-compose.sh:139` → `be/Dockerfile:33-36` 의
`migration` 타깃, `prisma migrate deploy`). 스크립트가 `set -Eeuo pipefail` 이라
**마이그레이션이 실패하면 새 이미지를 올리기 전에 배포가 멈추고 구 백엔드가 유지된다.**
그 앞단에서 CI(`Jenkinsfile.be.ci:123-131`)가 일회용 빈 Postgres 에 같은 것을 적용하고
드리프트까지 본다.

**드리프트 게이트는 통과한다 (확인함).**

```
pnpm --filter be exec prisma migrate diff \
  --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code
→ No difference detected  (exit 0)
```

Prisma 가 부분 유니크 인덱스를 표현하지도 인식하지도 못해서 `schema.prisma` 에 없어도
드리프트로 잡히지 않는다 — `nft_mints_user_pinned_unique`(-715) ·
`claim_requests_event_wallet_pending_unique`(-693) · 잔액 CHECK 제약(ADR-0010)이
이미 같은 방식으로 통과해 온 자리다.

**🔴 실패할 수 있는 지점은 하나뿐이다.** `CREATE UNIQUE INDEX` 는 **기존 데이터가 이미
조건을 어기고 있으면** 실패한다. 즉 한 사용자에게 `GENERATING`·`DECIDING` 행이 둘 이상
있는 DB 에서 멈춘다.

그럴 가능성은 낮다 — **`nft_mints` 에 행을 넣는 운영 코드가 이 티켓 전까지 하나도 없었다.**
머지된 코드는 전부 기존 행을 `update` 할 뿐이고(인덱서 · 관문 · 환불 · 만료),
`prisma/seed.ts` 에도 이 테이블이 없다. 그래도 배포 전에 한 줄로 확인할 수 있다.

```sql
SELECT "userId", count(*) FROM nft_mints
 WHERE status IN ('GENERATING','DECIDING') GROUP BY 1 HAVING count(*) > 1;
```

**막혔을 때.** 배포는 안전하게 멈추지만 거기서 끝나지 않는다 — `migrate deploy` 가 실패를
`_prisma_migrations` 에 기록해 **이후의 모든 배포가 같은 지점에서 거절된다.** 중복 행을
정리한 뒤 사람이 한 번 풀어 줘야 한다.

```bash
pnpm --filter be exec prisma migrate resolve --rolled-back 20260920090000_nft_mint_active_unique
```

**롤백 비대칭.** 새 백엔드가 헬스체크에 실패하면 스크립트가 이미지를 되돌리지만
(`deploy-compose.sh:178-182`) **마이그레이션은 되돌리지 않는다.** 이번 변경에는 무해하다 —
구 백엔드에는 `nft_mints` 에 행을 넣는 경로 자체가 없어 인덱스를 건드릴 일이 없다.

**잠금.** `CONCURRENTLY` 가 아니라 `ACCESS EXCLUSIVE` 를 잡는다. 빈 테이블이라 밀리초
단위이고, 그 시점에는 구 백엔드만 떠 있다.

### 값이 실측이 아니다

- **5 MiB** — 휴대폰 사진 상단을 보고 잡은 값이고, **GPU 쪽 입력 제약을 우리가 모른다**
  (AI 계약 §7-2 에 크기·해상도 제한이 없다). -754 가 붙고 실측이 나오면 조정할 상수 하나다.
- **WebP 를 받지 않는다.** 최신 기기가 WebP 로 저장하는 경우가 있어 사용자 문의로 돌아올 수
  있다. GPU 가 받아 주는지 확인되면 배열에 한 줄 더하는 일이다.

### 인덱스 조건이 상태 문자열을 SQL 에 박았다

`WHERE status IN ('GENERATING','DECIDING')` 이 마이그레이션에 리터럴로 들어가, 정본인
`NFT_MINT_STATUSES` 와 **두 벌**이 됐다. 상태값을 바꾸면 인덱스도 함께 고쳐야 하고, 그것을
강제하는 장치는 없다. `claim_requests` 가 이미 같은 상태라 새로 생긴 문제는 아니지만
**하나 늘었다.** 마이그레이션 주석과 `schema.prisma` 주석 양쪽에 짝을 적어 두었다.

### 동시 업로드의 최종 결과

선검사를 동시에 통과한 두 요청 중 **하나는 201, 하나는 409** 다. 진 쪽은 아무것도 남기지
않는다(행이 안 생긴다). 사용자 입장에서 잃는 것은 없고 화면은 진행 중 화면으로 가면 된다.
