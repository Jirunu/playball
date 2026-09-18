# S15P21A503-764 — 내 NFT 카드 조회 API 구현

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-764](https://ssafy.atlassian.net/browse/S15P21A503-764) |
| 제목 | [BE] 내 NFT 카드 조회 API 구현 |
| 브랜치 | `feature/S15P21A503-764-my-nft-card-api` (`develop` 에서 딴다 — §3-0) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) |
| 스토리 포인트 | 2 |
| 관련 | FE [S15P21A503-768](https://ssafy.atlassian.net/browse/S15P21A503-768) (`relates to`) · FE [-767](https://ssafy.atlassian.net/browse/S15P21A503-767) |

**완료 기준** (티켓 원문)

1. 현재 발행 상태(없음 · 생성 중 · 결정 대기 · 발행 중 · 완료 · 실패)와 `tokenId` · `imageCid` 를 돌려준다
2. 🔴 `Bytes` 컬럼(`sourceImage` · `generatedImage`)이 응답에 딸려 나가지 않게 `select` 를 명시한다
3. 결정 대기 상태면 남은 시간을 알 수 있는 값을 함께 준다

**티켓이 이 자리에서 정하라고 한 것**: 생성 결과 이미지를 화면에 보여주는 방법 — 별도 엔드포인트인가 data URI 인가.
→ **둘 다다.** 별도 엔드포인트로 빼되 바이너리가 아니라 base64 data URI 로 내린다. 근거는 §3-2 — 처음에 "별도 엔드포인트 + 바이너리" 로 적었다가 **전역 응답 봉투 때문에 불가능한 것을 확인하고 고쳤다.**

---

## 1. 왜 이 작업이 필요한가

발행 파이프라인은 사용자가 기다리는 구간이 길다.

```text
업로드 → [AI 생성 수십 초] → 결정 대기(30분) → 민팅 → [체인 전송·채굴] → 완료
         ↑ 폴링해야 안다                              ↑ 폴링해야 안다
```

지금 저장소에는 **쓰기 엔드포인트만 있고 읽기가 하나도 없다.**
[`nft-mints.controller.ts`](../../../be/src/modules/nft/nft-mints.controller.ts) 에 있는 것은
`POST :mintId/mint` 뿐이다. FE 세 화면([-766](https://ssafy.atlassian.net/browse/S15P21A503-766) ·
[-767](https://ssafy.atlassian.net/browse/S15P21A503-767) ·
[-768](https://ssafy.atlassian.net/browse/S15P21A503-768))이 **전부 같은 값을 읽어야 한다** —
-766 은 "이미 발행했으면 막는다", -767 은 "생성 결과와 남은 시간", -768 은 "tokenId 와 이미지".

세 화면이 하나씩 엔드포인트를 갖는 대신 **현재 상태 하나**를 읽게 한다.

## 2. 현재 상태

| 것 | 상태 |
|---|---|
| `nft_mints` 테이블 | 있다 ([-715](https://ssafy.atlassian.net/browse/S15P21A503-715)) |
| `NFT_MINT_STATUSES` 6값 | 있다 (`packages/shared/src/nft-mint.ts`) |
| `NFT_DECIDE_MINUTES` env (기본 30) | 있다 ([-763](https://ssafy.atlassian.net/browse/S15P21A503-763)) |
| 행을 만드는 경로 | ❌ 없다 — [-758](https://ssafy.atlassian.net/browse/S15P21A503-758) 몫 |
| 조회 경로 | ❌ 없다 — **이 티켓** |
| 바이너리 응답 선례 | ❌ **저장소에 하나도 없다** (§3-2) |

⚠️ **행을 만드는 -758 이 아직 없다.** 그래서 이 API 는 당분간 "없음" 만 돌려준다.
그것이 정상이고, e2e 는 픽스처를 직접 넣어 검증한다. -758 이 [-753](https://ssafy.atlassian.net/browse/S15P21A503-753)(AI 계약, 박진우)에
막혀 있는 것과 **이 티켓은 무관하다** — 읽는 쪽은 스키마만 있으면 된다.

## 3. 무엇을 할 것인가

### 3-0. 왜 `develop` 에서 따는가

[-761](https://ssafy.atlassian.net/browse/S15P21A503-761) · [-762](https://ssafy.atlassian.net/browse/S15P21A503-762)
와 달리 이 티켓은 **스키마를 바꾸지 않고 워커를 건드리지 않는다.** 읽기 전용이라 앞 둘과
겹치는 파일이 `nft-mints.controller.ts` · `nft-mints.service.ts` 둘뿐이고, 둘 다 추가만 한다.
독립 브랜치로 따서 **MR 을 따로 올린다** (셋 중 가장 먼저 머지될 수 있다).

⚠️ -761 이 추가하는 `mintFailReason` 은 이 티켓의 응답에 **넣지 않는다** (§6). 넣으면 순서 의존이 생긴다.

### 3-1. 현재 상태 조회

`GET /api/v1/users/{userId}/nft-mints/status` → **200**

기존 컨트롤러에 `@Get('status')` 를 더한다. 경로·가드 규약은 그대로 — `SelfOnlyGuard` 가
전역이라 `@UseGuards` 를 쓰지 않고, 실제 조회는 `@CurrentUser()` 세션 값으로 한다.

> **경로 이름을 `current` 에서 `status` 로 바꿨다.** [api_convention §1](../../api_convention.md)
> 이 *"행위는 하위 리소스로 명사화(동사 URL 금지)"* 이고 예시가 전부 명사다
> (`pregame-brief` · `result-summary` · `intents`). `current` 는 형용사라 그 결에서 벗어난다.
>
> 🔴 **`@Get('status')` 를 `@Get(':mintId')` 류보다 먼저 선언한다.** 나중에 단건 조회가
> 생기면 `status` 가 `mintId` 로 잡힌다. 지금은 `:mintId` 라우트가 `POST` 뿐이라 충돌이
> 없지만, 순서를 먼저 잡아 두는 비용이 0 이다.

핸들러 반환값(**봉투는 `ResponseInterceptor` 가 전역으로 씌운다** — api_convention §3):

```jsonc
{
  "mintId": "7",
  "status": "DECIDING",          // null 이면 발행을 시작한 적이 없다
  "imageCid": null,
  "tokenId": null,
  "txHash": null,
  "decideExpiresAt": "2026-09-18T08:05:00.000Z",  // DECIDING 일 때만, 그 외 null
  "createdAt": "2026-09-18T07:35:00.000Z"
}
```

**어느 행을 "현재" 로 보나** — 1인 1민팅이지만 실패·만료 행이 쌓일 수 있다. 우선순위:

1. `imageCid IS NOT NULL` 인 행 (= 관문을 지난 행). 부분 유니크 인덱스가 **최대 1개**를 보장한다
2. 없으면 `status IN (GENERATING, DECIDING)` 중 가장 최근 행
3. 없으면 가장 최근 행 (`FAILED`·`EXPIRED` 이력)
4. 그것도 없으면 `status: null`

1 이 2 보다 먼저인 것이 핵심이다 — 진행 중인 발행이 있으면 그것이 언제나 "현재" 다.

**`decideExpiresAt` = `createdAt + NFT_DECIDE_MINUTES`** (완료 기준 3). 서버가 남은 **초**를
계산해 주지 않고 **만료 시각**을 준다 — 응답 지연·시계 차이로 남은 초가 어긋나면 FE 의
카운트다운이 튄다. 만료 시각은 그 문제가 없다. [-763](https://ssafy.atlassian.net/browse/S15P21A503-763)
의 배치가 보는 기준(`createdAt < now − NFT_DECIDE_MINUTES`)과 **같은 식이어야** 화면과 배치가 어긋나지 않는다.
시간 필드명은 `~At` 접미사, 값은 ISO 8601 UTC (api_convention §5).

🔴 **`select` 를 명시한다** (완료 기준 2). `nft-mints.service.ts` 의 `GATE_SELECT` 와 같은 규약 —
Prisma 는 `select` 가 없으면 **모든 컬럼**을 가져오고, `generatedImage` 는 수 MB 다. 화면이
이 API 를 **폴링**하므로 여기서 새면 그대로 대역폭이 된다.

### 3-2. 🔴 생성 결과 이미지 — 별도 엔드포인트, 그런데 바이너리가 아니다

`GET /api/v1/users/{userId}/nft-mints/{mintId}/generated-image` → **200**

```jsonc
{ "image": "data:image/png;base64,iVBORw0KGgo…" }
```

**처음에 `image/png` 바이너리로 적었다가 고쳤다.** 이유:

[`response.interceptor.ts`](../../../be/src/common/interceptors/response.interceptor.ts) 가
**전역**이고 핸들러 반환값을 예외 없이 `JSON.parse(JSON.stringify(...))` 로 통과시킨 뒤
`{ success, data }` 로 감싼다. `Buffer` 를 돌려주면 `{"type":"Buffer","data":[137,80,…]}` 가
되어 봉투 안에 박힌다. **이미지가 아니라 숫자 배열이 나간다.**

빠져나가려면 둘 중 하나인데 둘 다 이 티켓의 값에 비해 비싸다.

| 우회 | 비용 |
|---|---|
| `@Res()` 로 raw 응답에 직접 쓴다 | 인터셉터뿐 아니라 `AllExceptionsFilter` 계약에서도 빠진다 |
| 인터셉터에 `@SkipEnvelope()` 예외를 판다 | **전역 파일을 고치는 일**이다. 저장소 전체의 응답 계약에 구멍을 내는 변경을 SP 2 짜리 조회 티켓이 할 일이 아니다 |

**저장소에 바이너리 응답 선례가 하나도 없다**(§2 표). 첫 사례를 만드는 값이 없다.

그래서 **세 번째 선택지**를 쓴다 — 엔드포인트는 분리하되 본문은 봉투 안의 data URI 다.
원래 data URI 를 기각했던 이유는 *"폴링 응답마다 수 MB 가 실린다"* 였는데, **엔드포인트를
분리하면 그 이유가 사라진다.** 상태 폴링(§3-1)에는 이미지가 실리지 않는다.

| | §3-1 상태 폴링 | §3-2 이미지 |
|---|---|---|
| 호출 빈도 | 수 초마다 | **결정 화면 진입 시 1회** |
| 이미지 포함 | ❌ | base64 (+33%) |
| 완료 기준 2 | 지켜진다 | 해당 없음 (이 엔드포인트의 존재 이유가 이미지다) |

⚠️ **감수하는 것**: 브라우저 캐시를 못 쓴다. 한 번만 부르는 화면이라 값이 작다.
FE 는 받은 문자열을 `<img src>` 에 그대로 넣으면 된다.

**민팅 후에는 이 엔드포인트가 필요 없다.** 핀이 끝나면 화면은 IPFS 게이트웨이에서 직접 읽는다
(-768 완료 기준 2). 이 엔드포인트는 **`DECIDING` 구간 전용**이다 — `generatedImage IS NULL`
이면 404.

### 3-3. 파일

| 파일 | 내용 |
|---|---|
| `be/src/modules/nft/nft-mints.controller.ts` | `@Get('status')` · `@Get(':mintId/generated-image')` 추가 |
| `be/src/modules/nft/dto/nft-mint-status.response.dto.ts` | 신규 |
| `be/src/modules/nft/dto/generated-image.response.dto.ts` | 신규 |
| `be/src/modules/nft/dto/nft-mint-id.param.dto.ts` | 신규 — 계획에 없다가 추가됐다 (§4-3-1) |
| `be/src/modules/nft/nft-mints.service.ts` | `findStatus()` · `loadGeneratedImage()` 추가 |
| `be/src/modules/nft/nft-mints.service.spec.ts` | 케이스 추가 |
| `be/test/nft-mints.e2e-spec.ts` | 신규 |
| `docs/api_convention.md` | §6 상태 표 에 `NFT_MINT_STATUSES` 행 추가 (§3-4) |

`nft.module.ts` 는 **건드리지 않는다** — 기존 컨트롤러·서비스에 메서드를 더하는 것뿐이다.

### 3-4. api_convention §6 표에 한 줄 추가

[api_convention §6](../../api_convention.md) 은 *"상태값은 `@app/shared` 가 단일 정본"* 이라며
도메인별 상태 상수를 표로 열거한다. **그 표에 NFT 발행이 없다.** `NFT_MINT_STATUSES` 는
[-715](https://ssafy.atlassian.net/browse/S15P21A503-715)·[-760](https://ssafy.atlassian.net/browse/S15P21A503-760)
때 만들어졌지만 **API 응답으로 나가는 것은 이 티켓이 처음**이라, 표에 올릴 책임이 여기 있다.

```
| NFT 발행 | `NFT_MINT_STATUSES` | `GENERATING` `DECIDING` `MINTING` `MINTED` `FAILED` `EXPIRED` |
```

## 4. 함정과 대응

### 4-1. 🔴 `Bytes` 컬럼이 새는 경로가 둘이다

완료 기준 2 가 가리키는 것은 `findStatus()` 지만, **`loadGeneratedImage()` 도 위험하다.**
거기서 `select: { generatedImage: true, userId: true }` 로 좁히지 않으면
`sourceImage`(얼굴 원본 사진)까지 메모리에 올라온다. 두 곳 다 명시한다.

### 4-2. 남의 행을 조회하는 요청

`SelfOnlyGuard` 가 `userId` 경로를 막지만(그쪽은 **403** — api_convention §2), `mintId` 는
막지 못한다 — 남의 `mintId` 에 자기 `userId` 를 붙일 수 있다. `loadForMint` 와 **같은 규약**으로
처리한다: **없는 행과 남의 행은 구분하지 않고 둘 다 404.** 남의 발행 존재 여부를 흘리지 않는다.

### 4-3. `BigInt` 는 서비스에서 문자열로 바꾼다

> 📝 **구현 중 정정.** 이 절은 원래 *"`ResponseInterceptor` 가 이미 하므로 `.toString()` 을
> 부르지 않는다"* 였다. **api_convention §3 만 읽고 쓴 것이라 틀렸다.**

인터셉터가 `bigint → string` 을 하는 것은 맞지만 그것은 **정밀도 유실을 막는 안전망**이고,
저장소의 실제 관행은 **서비스에서 명시적으로 `.toString()`** 이다 —
`users.service.ts:204,218-219`, `point-transactions` DTO 들이 전부 그렇게 한다.
같은 모듈의 `MintNftResponseDto` 도 컨트롤러에서 `NFT_MINT_COST.toString()` 을 부른다.

인터셉터에만 맡기면 **서비스 반환 타입(`bigint`)과 DTO 선언(`string`)이 갈려** 캐스트로
타입을 속여야 한다. CLAUDE.md §2-3 *"주변 코드 스타일에 맞춘다"* 와 §3 *"문서와 코드가
다르면 코드를 먼저 믿는다"* 에 따라 **코드 관행을 따른다.**

DTO 에는 타입을 `string` 으로 선언한다 — api_convention §5 가 *"ID·금액·tx hash 는 항상
문자열"* 이라고 못 박은 것이 이 직렬화의 결과다.

### 4-3-1. 경로 파라미터 검증 — 계획에 없던 파일이 하나 늘었다

> 📝 **구현 중 추가.** `NftMintIdParamDto` + `toNftMintId()`.

`BigInt('abc')` 는 `SyntaxError` 를 던진다. `@Param('mintId') mintId: string` 로 받아 서비스에
넘기면 **잘못된 입력이 400 이 아니라 500 으로 나간다.** 저장소의 확립된 대응은 **경로 DTO +
전역 `ValidationPipe`** 이고(`RaffleEventIdParamDto` · `WithdrawalIdParamDto`), 형식뿐 아니라
`MAX_BIGINT` 범위까지 본다 — 형식이 멀쩡한 `99999999999999999999` 는 드라이버가 던져 500 이 된다.

🔴 **`forbidNonWhitelisted: true` 때문에 DTO 에 `userId` 칸도 선언해야 한다.** 경로가
`/users/{userId}/nft-mints/{mintId}/…` 라 선언하지 않으면 정상 요청이 *"허용되지 않은 속성"*
으로 400 이 된다. `WithdrawalIdParamDto` 가 같은 이유로 같은 칸을 두고 있다.

### 4-4. 상태 6값을 FE 가 그대로 쓰는가

완료 기준 1 이 한글로 적은 여섯 가지(없음·생성 중·결정 대기·발행 중·완료·실패)는
`NFT_MINT_STATUSES` 의 여섯과 **정확히 대응하지 않는다** — "없음" 은 상태값이 아니라 **행이
없는 것**이고, `EXPIRED` 는 목록에 없다.

대응: `status: NftMintStatus | null` 로 내리고 **`null` 이 "없음"** 이다. `EXPIRED` 는
그대로 내린다(30분을 넘겨 폐기된 이력을 화면이 구분해 보여줄 수 있어야 한다).
Swagger 설명에 여섯 값의 뜻을 한 줄씩 적는다. 상태값 표기는 대문자 상수 — api_convention §5.

### 4-5. `imageCid` 를 그대로 내리나

내린다. `ipfs://` 접두사를 **붙이지 않는다** — 컨트랙트에 들어가는 값이 접두사 없는 원문이고
(`MintCardSignaturePayload.cid` 주석), 게이트웨이 URL 조립은 화면 몫이다(-768 완료 기준 2).
서버가 게이트웨이 도메인을 모르는 상태이기도 하다 (🔴 전용 도메인이 저장소 어디에도 없다 — -768 이 정한다).

### 4-6. 주석에 티켓 번호를 쓸 것인가

[comment_convention §3](../../comment_convention.md) 은 *"티켓 번호 나열"* 과 *"미래 티켓 지시"*
를 **금지 패턴**으로 적었다. 그런데 `nft-mints.service.ts` · `charge-mint.worker.ts` ·
`schema.prisma` 를 비롯해 **저장소 전반이 티켓 번호를 달고 있다.**

CLAUDE.md §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고, 차이와 문서 갱신 필요성을
보고한다"* 와 §2-3 *"주변 코드 스타일에 맞춘다"* 에 따라 **주변 스타일을 따른다**(번호를 쓴다).
**이 불일치는 결과 문서에 보고만 하고 이 티켓에서 고치지 않는다** — 컨벤션 문서를 고치는 것은
팀 합의가 필요한 별개의 일이다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 없음 | 행이 없는 사용자 → `status: null`, 200 |
| 우선순위 | `MINTED` 행 + 그 뒤 `GENERATING` 행이 있으면 `MINTED` 를 돌려준다 (§3-1 규칙 1) |
| 🔴 Bytes 누출 | `findStatus()` 응답 JSON 에 `sourceImage`·`generatedImage` 키가 **없다** (완료 기준 2) |
| 남은 시간 | `DECIDING` 행의 `decideExpiresAt` 이 `createdAt + NFT_DECIDE_MINUTES` 와 같다 (완료 기준 3) |
| 그 외 상태 | `MINTING`·`MINTED` 행의 `decideExpiresAt` 이 `null` |
| 봉투 | e2e — 두 응답 모두 `{ success: true, data: … }` 안에 들어 있다 |
| 이미지 | `DECIDING` 행 → `data.image` 가 `data:image/png;base64,` 로 시작하고 디코드하면 원본 바이트와 같다 |
| 이미지 없음 | `generatedImage` NULL → 404 |
| 남의 행 | 남의 `mintId` → 404 (403 이 아니다) |
| BigInt | `tokenId` 가 문자열로 내려간다 (인터셉터가 한다 — §4-3) |
| 라우트 순서 | `GET …/nft-mints/status` 가 200 이다 (`:mintId` 로 잡히지 않는다) |
| 경계 | `pnpm depcruise` 0 violations |
| 최종 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · e2e |

## 6. 하지 않을 것

- **`ResponseInterceptor` 를 고치지 않는다.** 봉투 예외(`@SkipEnvelope`)를 파는 것은 저장소
  전체 응답 계약을 건드리는 일이고, 이 티켓의 필요로 정당화되지 않는다 (§3-2).
- **`mintFailReason`(-761 이 추가) 을 응답에 넣지 않는다.** 넣으면 이 MR 이 -761 머지에 묶인다.
  실패 사유 노출은 -762 머지 후 별도로 판단한다.
- **에러 코드를 새로 만들지 않는다.** 404 는 기존 `NOT_FOUND` 로 충분하다. 만들더라도
  `be/src/common/errors/codes.ts` 에만 넣는다 — 도메인 코드는 FE 에 옮기지 않는다
  (api_convention §9-1: FE 는 모르는 코드를 폴백 문구로 처리한다).
- **발행 이력 목록 API 를 만들지 않는다.** 완료 기준은 **현재 상태** 하나다. 1인 1민팅이라
  목록이 의미 있는 화면이 없다.
- **`tokenURI` 를 체인에서 읽지 않는다.** `imageCid` 로 화면이 조립할 수 있고, 조회마다 RPC 를
  때리면 폴링이 그대로 RPC 부하가 된다.
- **폴링 대신 SSE·WebSocket 을 만들지 않는다.** 요청받지 않았고, 저장소에 그 선례가 없다.
- **상태 전이를 하지 않는다.** 순수 읽기다.
- **게이트웨이 URL 을 서버가 조립하지 않는다.** -768 이 도메인을 정한다 (§4-5).
- **comment_convention 과 코드의 불일치를 고치지 않는다.** 보고만 한다 (§4-6).

## 7. 열린 질문

1. **`EXPIRED` 행을 "현재" 로 돌려주는 것이 맞나.** §3-1 규칙 3 에 따라 돌려준다.
   화면이 "결과가 만료돼 사라졌다" 를 보여줄 수 있어야 한다고 봤는데, -766 이 그것을
   "없음" 과 같게 취급한다면 규칙 3 에서 `EXPIRED` 를 빼는 편이 단순하다.
2. **이미지 응답의 크기 상한.** 업로드·생성 결과 크기 제한은
   [-758](https://ssafy.atlassian.net/browse/S15P21A503-758) 이 API 계층에서 건다.
   그것이 정해지기 전까지 이 엔드포인트는 DB 에 있는 것을 그대로 내린다 — base64 로 +33%
   불어나므로, -758 이 상한을 정할 때 이 엔드포인트를 함께 본다.
