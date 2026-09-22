# S15P21A503-758 — NFT 카드 이미지 업로드 API 구현 (계획)

- **티켓**: [S15P21A503-758](https://ssafy.atlassian.net/browse/S15P21A503-758)
- **제목**: [BE] NFT 카드 이미지 업로드 API 구현
- **브랜치**: `feature/S15P21A503-758-nft-image-upload-api`
- **담당**: 이정태
- **상위 에픽**: [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행
- **완료 기준**(티켓 원문)
  1. 사진을 받아 `nft_mints` 행을 `GENERATING` 으로 만들고 즉시 응답한다
  2. 상태 상수와 전이 규칙을 코드에 정의한다 (스키마 주석의 5값은 잠정이다)
  3. 이미 진행 중인 행이 있거나 이미 발행을 마친 사용자는 거절한다
  4. 업로드 크기·형식 제한을 API 계층에서 건다

---

## 1. 왜 이 작업이 필요한가

NFT 발행 파이프라인은 **뒤쪽부터 완성돼 있다.** 민팅 관문(-760) · 체인 전송(-761) ·
환불(-762) · 만료 배치(-763) · 조회(-764) · 인덱서 `tokenId` 기록(-757)이 전부 머지됐는데,
**그 파이프라인에 행을 처음 넣는 입구가 없다.**

지금 `nft_mints` 에 행을 만드는 코드는 저장소 어디에도 없다. 그래서 완성된 뒤쪽 전부가
**사람이 손으로 DB 에 행을 넣어야만** 돌아가는 상태다(실제로 e2e 스펙들이 그렇게 한다).
이 티켓이 그 입구를 만든다.

입구를 열면 흐름이 이렇게 이어진다.

```text
[-758 이 티켓]  사진 업로드 → nft_mints 행(GENERATING) 생성 → 즉시 201
        ↓
[-759 다음 티켓] 워커가 GENERATING 행을 집어 GPU 서버에 생성 요청 · 폴링
                → generatedImage 채우고 DECIDING 으로 전이, sourceImage 를 NULL 로 비움
        ↓
[-760 완료]     사용자가 민팅 → 핀 · 마일리지 차감 (관문, 되돌릴 수 없음)
```

## 2. 현재 상태

### 있는 것

| 무엇 | 어디 |
|---|---|
| `nft_mints` 테이블 · 1회 제한 부분 유니크 인덱스 | `be/prisma/schema.prisma` (-715) |
| 상태 상수 6종 + 전이 다이어그램 | `packages/shared/src/nft-mint.ts` (`NFT_MINT_STATUSES`, -760) |
| 상태 조회 · 생성 결과 조회 · 민팅 · 서명 제출 | `be/src/modules/nft/nft-mints.controller.ts` |
| GPU ↔ BE 생성 API 계약 | `docs/ai_api_contract.md` §7 (-753) |
| 저장·파기 시점 결정 | `docs/adr/0014-nft-image-pin-on-mint.md` |

### 없는 것

- **사진을 받는 엔드포인트.** `nft_mints` 에 행을 만드는 코드가 0개다.
- **멀티파트 업로드를 받아 본 적이 없다.** 저장소 전체에 `FileInterceptor` · `multer` 사용처가 없다.
- 업로드 크기·형식 상수.

### 완료 기준 2번에 대한 사실 확인

> "상태 상수와 전이 규칙을 코드에 정의한다 (스키마 주석의 5값은 잠정이다)"

**이미 -760 이 채웠다.** `packages/shared/src/nft-mint.ts` 가 6값(`EXPIRED` 포함)을
`as const` 배열로 정의하고 전이 다이어그램·되돌림 가능 여부 표까지 담고 있으며, 서비스들이
문자열 리터럴 대신 이 상수를 쓴다. 스키마 주석의 "5값 잠정" 은 해소된 상태다.

이 티켓은 그 상수를 **쓰기만 한다.** 전이 규칙을 별도 테이블(`Record<status, status[]>`)로
또 만들지는 **않는다** — 전이는 각 서비스의 `where` 절이 강제하고 있고(`updateMany` 의
조건절이 곧 전이 가드다), 아무도 읽지 않는 표를 하나 더 두면 실제 규칙과 어긋날 때
**문서가 코드를 배신하는 쪽**이 된다. → **열린 질문 ③** 에 남긴다.

## 3. 무엇을 할 것인가

### 3-0. 전송 방식 — multipart 로 받는다

**이것이 이 티켓의 유일한 큰 결정이다.** 두 선택지를 비교했다.

| | ① `multipart/form-data` (**채택**) | ② JSON 본문에 base64 data URI |
|---|---|---|
| 본문 크기 한도 | multer `limits.fileSize` 로 **이 라우트만** 건다 | Express `json` 기본 한도가 **100KB** — 사진이 안 들어간다 |
| 한도를 늘리려면 | 필요 없음 | `bootstrap.ts` 에서 **전역**으로 늘려야 한다 → 모든 JSON 엔드포인트의 한도가 함께 커진다 |
| 크기 낭비 | 없음 | base64 라 33% 증가 |
| 새 의존성 | **없음.** `FileInterceptor` 는 이미 직접 의존성인 `@nestjs/platform-express` 가 제공하고, multer 2.2.0 이 그 안에 들어 있다 | 없음 |
| 초과 요청 처리 | 스트림 도중 **끊는다** | 전부 받은 뒤 거절 |

②는 "업로드 한 줄 때문에 저장소 전체의 요청 본문 한도를 푸는" 변경이라 기각한다.
AI 계약(§7-2)이 GPU 에 보낼 때 data URI 를 쓰는 것과는 **다른 층**이다 — 그 변환은 -759 가
DB 에서 꺼내 하면 된다.

> ⚠️ `@types/multer` 는 설치하지 않는다. Nest 의 multer 인터페이스는 `Express.Multer` 전역
> 타입을 참조하지 않으므로, 핸들러가 받는 파일은 **필요한 세 칸만 가진 로컬 인터페이스**로
> 타이핑한다. 새 의존성 0개를 유지한다.

### 3-1. 엔드포인트

```
POST /api/v1/users/{userId}/nft-mints
Content-Type: multipart/form-data
  image: <파일 1개>
→ 201 { success: true, data: NftMintStatusResponseDto }
```

- 기존 `NftMintsController`(`users/:userId/nft-mints`)에 **핸들러 하나만** 더한다.
  소유권 검사는 전역 `SelfOnlyGuard` 가 하던 대로 한다.
- 응답은 **`NftMintStatusResponseDto` 를 그대로 재사용**한다. 업로드 직후 화면이 하는 일이
  폴링이고, 폴링이 읽는 것이 이 DTO 다 — 모양이 같으면 화면이 응답을 갈아 끼울 필요가 없다.
- 리터럴 경로(`status`)보다 뒤, `:mintId` 계열보다 앞에 둔다 (`POST` 루트 경로라 충돌 없음).

### 3-2. 파일 단위

| 파일 | 무엇을 |
|---|---|
| `be/prisma/migrations/<ts>_nft_mint_active_unique/migration.sql` **(신규)** | 진행 중 행 1개를 강제하는 부분 유니크 인덱스 (3-5) |
| `be/prisma/schema.prisma` | 그 인덱스를 `NftMint` 모델 주석에 기록 (Prisma 가 부분 유니크를 표현하지 못한다) |
| `be/src/modules/nft/nft-image-upload.ts` **(신규)** | 업로드 제약 한 곳: 최대 바이트 · 허용 MIME · 매직바이트 검사 · multer 오류를 `AppException` 으로 바꾸는 인터셉터 |
| `be/src/modules/nft/nft-mints.controller.ts` | `POST` 핸들러 + Swagger(`@ApiConsumes`) |
| `be/src/modules/nft/nft-mints.service.ts` | `startGeneration(userId, image)` 추가 |
| `be/src/common/errors/codes.ts` | `NFT_MINT_IN_PROGRESS` · `NFT_IMAGE_TOO_LARGE` · `NFT_IMAGE_UNSUPPORTED_TYPE` 추가 |
| `be/src/modules/nft/nft-mints.service.spec.ts` | 거절 분기 · `select` 에 `Bytes` 없음 단위 테스트 |
| `be/test/nft-image-upload.e2e-spec.ts` **(신규)** | 실제 multipart 업로드 · 한도 초과 · 형식 위반 · 중복 거절 |

### 3-3. 제약값

| 항목 | 값 | 근거 |
|---|---|---|
| 최대 크기 | **5 MiB** | 휴대폰 사진 상단이 3~5MB. -759 가 이것을 base64 로 바꿔 GPU 에 보내면 약 6.7MB JSON 이 된다 |
| 허용 형식 | `image/png` · `image/jpeg` | AI 계약 §7-2 의 예시가 `data:image/jpeg`. 결과물은 PNG 로 고정돼 있다 |
| 파일 개수 | 1 | `FileInterceptor` |

**형식은 두 번 본다.**
① `fileFilter` 가 `Content-Type` 으로 거른다 — 스트림을 **읽기 전에** 끊으려면 이것뿐이다.
② 서비스가 **매직바이트**(PNG `89 50 4E 47`, JPEG `FF D8 FF`)를 확인한다 — ①의 값은
클라이언트가 지어낸 문자열이라 그것만으로는 "형식 제한" 이 아니다. 12줄짜리 검사다.

### 3-4. 거절 규칙 (완료 기준 3)

| 상황 | 판정 | 상태 코드 |
|---|---|---|
| `imageCid` 가 있는 행이 있다 | 발행을 마쳤다 | 409 `NFT_ALREADY_MINTED` (기존 코드 재사용) |
| `GENERATING` · `DECIDING` 행이 있다 | 진행 중이다 | 409 `NFT_MINT_IN_PROGRESS` (신규) |
| 5 MiB 초과 | | 400 `NFT_IMAGE_TOO_LARGE` (신규) |
| PNG·JPEG 아님 | | 400 `NFT_IMAGE_UNSUPPORTED_TYPE` (신규) |

- **`MINTING` 은 따로 보지 않아도 된다.** 관문이 `imageCid` 기록과 `MINTING` 전이를 한
  트랜잭션에서 하므로 `imageCid` 없는 `MINTING` 행은 존재할 수 없다. 첫 줄이 덮는다.
- **`NFT_MINT_NOT_READY` 를 재사용하지 않는다.** 그쪽은 *"민팅할 차례가 아니다"* 이고
  이쪽은 *"업로드를 또 하지 마라"* 다. 화면의 행동이 다르다 — 이쪽은 결과 화면으로 보내야 한다.
- 크기·형식 위반에 413·415 를 쓰지 않는다. `api_convention.md` §2 의 표에 그 둘이 없고,
  전역 필터의 `STATUS_FALLBACK_CODE` 에도 없어 **413 은 `INTERNAL_ERROR` 로 새어 나간다.**
  400 + 전용 코드가 규약 안에 있는 표현이다.

### 3-5. 진행 중 행은 DB 가 하나로 강제한다 (사용자 결정)

3-4 의 선검사는 읽기 → 쓰기라 동시 업로드 두 번 사이를 막지 못한다. 기존 1회 제한 인덱스는
`WHERE imageCid IS NOT NULL` 조건부라 **아직 핀 전인 행끼리는 겹칠 수 있다.**

그래서 **축이 다른 부분 유니크 인덱스를 하나 더** 둔다.

```sql
CREATE UNIQUE INDEX "nft_mints_user_active_unique"
    ON "nft_mints" ("userId")
    WHERE "status" IN ('GENERATING', 'DECIDING');
```

- **선례가 그대로 있다.** `claim_requests_event_wallet_pending_unique`(미결 접수 1개,
  `WHERE status = 'ACCEPTED'`)와 같은 모양이고, 그 P2002 를 409 로 옮기는 코드도
  `claims.service.ts` 의 `toAcceptError` 에 이미 있다. 같은 방식으로 쓴다.
- **범위는 "동시에 1개" 다.** `FAILED`·`EXPIRED` 는 조건 밖이라 생성이 실패하거나 30분이
  지나면 다시 올릴 수 있다 — ADR-0014 가 대안 F 를 기각하며 정한 *"핀 전이면 몇 번이든 다시
  시도할 수 있다"* 를 그대로 지킨다. `MINTING` 도 넣지 않는다: 관문이 `imageCid` 기록과
  같은 트랜잭션이라 기존 인덱스가 이미 덮는다.
- 선검사(3-4)는 **남긴다.** 5 MiB 를 헛되게 받지 않으려는 편의 장치이고, 보증은 인덱스가 한다.
  `loadForMint` 가 쓰는 구조와 같다.

> ⚠️ **대가**: 상태 문자열 두 개가 SQL 에 박혀 `NFT_MINT_STATUSES` 와 정본이 둘이 된다.
> `claim_requests` 가 이미 같은 상태이고, 마이그레이션 주석에 짝을 적어 둔다.

### 3-6. 하지 않는 것과 그 이유 — GPU 호출

티켓 설명의 *"AI 생성을 요청하는 API"* 를 **이 핸들러가 GPU 를 부르는 것**으로 읽지 않는다.

- `nft_mints` 에 **`job_id` 를 담을 칸이 없다.** 여기서 `POST /nft/generate` 를 불러 받은
  `job_id` 를 적을 곳이 없어 폴링(-759)이 그것을 다시 찾지 못한다.
- 티켓 본문이 *"접수만 하고 끝낸다"* 라고 못 박았고, 완료 기준 네 줄 어디에도 GPU 호출이 없다.
- -759 의 제목이 "생성 결과 **수신** 워커" 다.

즉 **`GENERATING` 행 자체가 큐**이고, -759 워커가 그것을 집어 GPU 에 시작 요청과 폴링을
모두 한다. → 이 해석이 맞는지 **열린 질문 ①**.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 업로드가 행을 만든다 | e2e: 8바이트 PNG 첨부 → 201 · `data.status === 'GENERATING'` · DB 행의 `sourceImage` 가 보낸 바이트와 같다 |
| 즉시 응답한다 | e2e 가 외부 호출 없이 끝나는 것으로 확인 (GPU 포트를 부르지 않는다) |
| 진행 중 거절 (선검사) | e2e: 같은 계정으로 두 번째 업로드 → 409 `NFT_MINT_IN_PROGRESS` |
| 진행 중 거절 (인덱스) | 단위: `create` 가 P2002 를 던지면 같은 409 로 옮긴다 / e2e: `GENERATING` 행 둘을 직접 넣으면 DB 가 거절한다 |
| 발행 완료 거절 | e2e: `imageCid` 채운 행을 심고 업로드 → 409 `NFT_ALREADY_MINTED` |
| 크기 제한 | e2e: 5 MiB + 1 바이트 첨부 → 400 `NFT_IMAGE_TOO_LARGE` |
| 형식 제한 (헤더) | e2e: `text/plain` 첨부 → 400 `NFT_IMAGE_UNSUPPORTED_TYPE` |
| 형식 제한 (내용) | e2e: `image/png` 이라 주장하는 텍스트 바이트 → 400 `NFT_IMAGE_UNSUPPORTED_TYPE` |
| 인증·소유권 | e2e: 토큰 없음 401 · 남의 `userId` 403 |
| `Bytes` 컬럼이 응답에 안 샌다 | 단위: 서비스가 넘긴 `select` 에 `sourceImage`·`generatedImage` 가 없다 / e2e: 201 본문에 `image` 계열 키가 없다 |
| 전체 | `pnpm lint` · `pnpm typecheck` **각 1회** (MR 직전), `pnpm test` |

## 5. 하지 않을 것

- **GPU 서버 호출·폴링·`DECIDING` 전이** — -759.
- **`sourceImage` 를 NULL 로 비우는 처리** — 생성 **성공** 시점의 일이라 -759 몫이다.
- **생성 시도 횟수 상한** — ADR-0014 §결과가 열린 질문으로 남겨 뒀다.
- **이미지 리사이즈·EXIF 제거·얼굴 검출** — 요청에 없다. `sharp` 류 새 의존성이 필요하다.
- **전역 요청 본문 한도 변경** — 3-0 참조.
- **FE 화면** — -766.
- **`modules/README.md` 라우트 표 갱신** — 그 절에 `nft` 항목이 아예 없다. `readme-routes.spec.ts`
  는 "문서에 적힌 것이 실재하는가" 한 방향만 보므로 갱신 의무가 없고, 지금 여는 라우트
  하나 때문에 절을 새로 만들면 나머지 4개 라우트도 함께 적어야 해 범위가 커진다.
- **새 의존성 추가** — `@types/multer` 포함해 0개.

## 6. 열린 질문 — **전부 확정됐다** (2026-09-20)

| | 질문 | 결정 |
|---|---|---|
| ① | GPU 호출을 이 API 가 하는가? | **부르지 않는다.** `GENERATING` 행 자체가 큐이고 -759 가 시작 요청과 폴링을 모두 한다 (3-6) |
| ② | `GENERATING`·`DECIDING` 중복을 DB 로 막을까? | **막는다.** 범위는 "동시에 1개", 수단은 부분 유니크 인덱스 (3-5). ADR-0014 는 고치지 않는다 |
| ③ | 전이 규칙 표를 따로 만들까? | **만들지 않는다.** 완료 기준 2번은 -760 이 이미 채웠다 (2절 끝) |
| ④ | 크기·형식 제한값 | **5 MiB · PNG + JPEG** (3-3). WebP 는 넣지 않는다 |

② 를 정할 때 함께 확인한 것 — **"사용자당 1개" 의 범위는 동시성이지 평생이 아니다.**
`FAILED`·`EXPIRED` 행은 인덱스 조건 밖이라 재시도가 살아 있다. 생성이 실패한 사용자가
영영 카드를 못 만드는 쪽(ADR-0014 대안 F)은 **택하지 않았다.**

남은 미지수 하나는 **GPU 쪽 입력 제약을 우리가 모른다는 것**이다 — AI 계약 §7-2 에 크기·
해상도 제한이 없다. 5 MiB 는 그 값이 밝혀지면 조정할 수 있는 상수 하나다.
