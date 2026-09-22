# S15P21A503-766 — NFT 카드 발행 사진 업로드 화면 (계획)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-766](https://ssafy.atlassian.net/browse/S15P21A503-766) |
| 제목 | [FE] NFT 카드 발행 사진 업로드 화면 구현 |
| 브랜치 | `feature/S15P21A503-766-nft-mint-upload-page` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 포인트 | 5 |

**완료 기준** (티켓 원문)

1. 사진을 올리고 생성 요청을 보낸 뒤 진행 상태를 보여준다
2. 🔴 동의 문구 두 가지를 넣는다 — "민팅된 이미지는 삭제할 수 없습니다" 와 원본 사진이 외부 GPU 서버로 전송된다는 안내
3. 발행이 사용자당 1회이고 비용이 든다는 것을 누르기 전에 알 수 있다
4. 이미 발행했거나 진행 중이면 화면에서 막는다

근거: [`docs/adr/0014-nft-image-pin-on-mint.md`](../../adr/0014-nft-image-pin-on-mint.md) §결과
참고: 외부 전송 동의 문구의 정확한 내용은 [-755](https://ssafy.atlassian.net/browse/S15P21A503-755) 확인 결과를 따른다.

---

## 1. 왜 이 작업이 필요한가

NFT 발행 파이프라인은 **BE·컨트랙트가 전부 끝났는데 들어가는 문이 없다.** 업로드 API
(`-758`)까지 어제 develop 에 머지되어, 지금 없는 것은 **사용자가 사진을 고를 화면 하나**다.

이 화면이 단순한 파일 입력이 아닌 이유는 **뒤에 오는 일이 되돌릴 수 없어서**다.

```
[이 화면]  사진 업로드 ──────────────── 되돌릴 수 있다 (DB 에만 있다)
              ↓  GPU 생성 (수십 초)
[-767]     결과 확인 → 민팅 버튼 ────── 🔴 여기부터 되돌릴 수 없다
                                         마일리지 1,000 MLG 차감 + IPFS 영구 핀
[-768]     발행된 카드 조회
```

ADR-0014 가 정한 설계가 *"되돌릴 수 있는 단계를 앞에 두고, 되돌릴 수 없는 단계를 사용자의
명시적 선택 뒤로 미룬다"* 이다. 그 **명시적 선택의 첫 지점이 이 화면**이고, 여기서 받는
동의가 없으면 사용자는 자기 얼굴 사진이 외부 서버로 나가는 것도, 민팅된 이미지를 지울 수
없다는 것도 모른 채 흐름에 들어간다.

## 2. 현재 상태

### 2-1. BE 가 낸 것 — 그대로 쓴다

`be/src/modules/nft/nft-mints.controller.ts`. 전부 `/api/v1/users/{userId}/nft-mints` 아래다.

| 메서드 · 경로 | 이 티켓에서 쓰나 | 비고 |
|---|---|---|
| `POST /` | ⭕ | **multipart/form-data**, 필드명 `image`, PNG·JPEG, 최대 5MB → 201 |
| `GET /status` | ⭕ | 폴링. `status` · `mintId` · `imageCid` · `tokenId` · `decideExpiresAt` |
| `GET /{mintId}/generated-image` | ❌ | -767 |
| `POST /{mintId}/mint` | ❌ | -767 |
| `POST /{mintId}/signature` | ❌ | -767 |

상태값과 비용은 `@app/shared` 가 정본이다. FE 가 자기 문자열을 만들지 않는다.

```ts
NFT_MINT_STATUSES = ['GENERATING','DECIDING','MINTING','MINTED','FAILED','EXPIRED']
NFT_MINT_COST = 1_000n   // MLG
```

`status: null` 은 이 여섯에 없다 — **"발행을 시작한 적이 없다"** 이고 상태값이 아니다.

업로드가 거절되는 409 두 가지가 **화면의 행동을 가른다** (BE 주석 원문):

| 코드 | 뜻 | 화면 |
|---|---|---|
| `NFT_ALREADY_MINTED` | 기회를 이미 썼다 | 발행 버튼을 없앤다 |
| `NFT_MINT_IN_PROGRESS` | 진행 중인 발행이 있다 | 진행 화면으로 보낸다 |

400 도 둘로 갈린다 — `NFT_IMAGE_TOO_LARGE` · `NFT_IMAGE_UNSUPPORTED_TYPE`.
BE 는 헤더뿐 아니라 **실제 시그니처 바이트까지** 본다.

### 2-2. FE 에 없는 것

- `features/nft-cards/` 자체가 없다. NFT 관련 코드가 FE 에 한 줄도 없다
- `ROUTE_PATHS` 에 카드 경로가 없다
- `app/api/client.ts` 가 **JSON 만 보낸다** — `body` 를 무조건 `JSON.stringify` 하고
  `Content-Type: application/json` 을 붙인다. 멀티파트 경로가 없다

### 2-3. 막혀 있는 것 — 동의 문구

`-755`(원본 사진의 GPU 서버 보관·파기 정책 확인)가 아직 `해야 할 일`이다. 그 티켓의
완료 기준이 *"그 내용을 FE 업로드 화면 동의 문구에 쓸 수 있는 문장으로 정리한다"* 이므로,
**보관 기간과 파기 시점을 지금 단정할 수 없다.**

→ 사용자 결정(2026-09-20): **보관 기간을 단정하지 않는 잠정 문구로 진행**한다.
확정되면 문구만 교체할 수 있게 **한 파일에 모은다.**

## 3. 무엇을 할 것인가

```
fe/
├─ .env.example                           + VITE_NFT_MINTS_ADAPTER
├─ Dockerfile                             + 같은 ARG
├─ src/app/
│  ├─ api/client.ts                       FormData 통과 (2줄)
│  ├─ routePaths.ts                       + card · cardNew · cardDecide
│  ├─ routes.tsx                          + /card/new (AuthRouteGuard)
│  └─ components/AppHeader.tsx            + "카드 발행" 링크
└─ src/features/nft-cards/                🆕 feature 하나
   ├─ index.ts
   ├─ model/types.ts
   ├─ api/nftMintsApi.ts
   ├─ adapters/{nftMintsAdapterPort,httpNftMintsAdapter,mockNftMintsAdapter,nftMintsAdapter}.ts
   ├─ legal/NftMintConsentText.tsx
   ├─ lib/photoFile.ts
   └─ components/NftUploadPage.tsx
infra/compose/fe.build.args               + VITE_NFT_MINTS_ADAPTER=http
```

### 3-1. `app/api/client.ts` — 멀티파트 (2줄)

도메인을 모르는 계층이라는 성질을 유지한다. `FormData` 는 브라우저 표준 타입이지
도메인 지식이 아니다.

```ts
// buildHeaders
if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
// sendRequest
body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
```

🔴 **`Content-Type` 을 직접 붙이면 안 된다.** 멀티파트는 `boundary` 파라미터가 필요하고
그 값은 브라우저가 만든다. 우리가 `multipart/form-data` 만 적으면 boundary 가 없어
**서버가 본문을 파싱하지 못한다.** 헤더를 빼는 것이 곧 고치는 것이다.

### 3-2. `features/nft-cards/model/types.ts`

```ts
export type NftMint = {
  mintId: string | null
  status: NftMintStatus | null      // @app/shared 의 타입을 그대로 쓴다
  imageCid: string | null
  tokenId: string | null
  txHash: string | null
  decideExpiresAt: string | null    // DECIDING 일 때만
  createdAt: string | null
}
```

- 응답 타입(`NftMintStatusResponse`)과 화면 타입(`NftMint`)을 나눈다 (코드 규칙 3).
  지금은 모양이 같지만 계약이 바뀔 때 화면까지 흔들리지 않게 한다
- `tokenId` 는 `string` 이다. `number` 로 다루지 않는다 (코드 규칙 4)
- 업로드 제약 상수(5MB · `image/png` · `image/jpeg` · 필드명 `image`)를 여기 둔다.
  **BE 값과 어긋나면 화면이 통과시킨 파일이 서버에서 400 이 된다**

### 3-3. `api/nftMintsApi.ts`

`fetchMintStatus(userId, signal)` · `uploadPhoto(userId, file)` 둘.

- 조회만 `AbortSignal` 을 받는다. 업로드는 받지 않는다 — 끊어도 서버가 만든 행이
  취소되지 않아, 실제로 생긴 발행을 사용자에게 못 알려주는 상태가 된다 (코드 규칙 9)
- `parseNftMint` 가 런타임 검증을 한다. `status` 는 `NFT_MINT_STATUSES` 에 있는 값이거나
  `null` 이어야 한다. **`@app/shared` 를 기준으로 판정하므로 `CANCELED`/`CANCELLED` 같은
  철자 어긋남이 생길 자리가 없다**
- `/api/v1` 접두사가 이 파일로 **3번째**가 된다 (`authApi` · `adminBettingEventsApi` ·
  여기). `.claude/CLAUDE.md` 가 *"3곳이 되면 `client.ts` 로 뺀다"* 고 적어 뒀다 —
  §6 에 적은 대로 이 티켓에서 하지 않고 별도 chore 로 남긴다 (범위 밖 + 남의 파일 3개)

### 3-4. `adapters/`

`nftMintsAdapterPort.ts` 의 인터페이스는 이 티켓에서 **둘만** 연다. -767 이 `mint` ·
`submitSignature` · `discard` 를 더한다.

```ts
export interface NftMintsAdapter {
  getStatus(userId: string, signal?: AbortSignal): Promise<NftMint>
  uploadPhoto(userId: string, file: File): Promise<NftMint>
}
```

`nftMintsAdapter.ts` 는 `VITE_NFT_MINTS_ADAPTER` 로 고르고 **모르는 값이면 던진다**
(`authAdapter` · `claimsAdapter` 와 같은 방식). 기본값을 두지 않는다.

**목업이 진짜로 움직여야 한다.** 헤드리스로는 폴링 전이를 확인할 방법이 목업뿐이다.
`setTimeout` 대신 **업로드 시각을 기록하고 읽을 때 경과로 계산**한다 — 타이머를 들고
있지 않아 새로고침해도 상태가 이어진다.

```
업로드 직후 ~ 8초   GENERATING
8초 경과            DECIDING, decideExpiresAt = 업로드시각 + 30분
```

목업도 `parseNftMint` 를 거친다 (코드 규칙 3). 우회하면 연동 시점에 검증 안 된 채로 붙는다.

### 3-5. `lib/photoFile.ts` — 순수함수

`validatePhotoFile(file): string | null` 하나. 크기·MIME 을 보고 문구를 돌려준다.
아무것도 import 하지 않는다 (코드 규칙 5, `model/types.ts` 상수만 받는다).

**서버 검증을 대신하는 것이 아니다.** BE 는 시그니처 바이트까지 보고 우리는 못 본다.
이것은 *5MB 사진을 올려놓고 왕복을 기다렸다가 거절당하는 것*을 줄이는 장치이고,
판정의 정본은 서버다. 그래서 400 두 코드의 화면 처리를 따로 남긴다.

### 3-6. `legal/NftMintConsentText.tsx` — 🔴 잠정 문구

문구를 **이 파일 하나에** 모은다. `-755` 가 끝나면 여기만 고친다.
`features/auth/legal/` 과 같은 배치다.

| 동의 | 문구 (잠정) | 근거 |
|---|---|---|
| 영속성 | **민팅된 이미지는 삭제할 수 없습니다.** IPFS 에 영구히 올라가며, 저희가 핀을 떼도 CID 를 아는 누구나 가져갈 수 있습니다 | ADR-0014 §맥락 ② — 확정된 사실이다 |
| 외부 전송 | 원본 사진은 이미지 생성을 위해 **외부 GPU 서버로 전송**됩니다. 생성이 끝나면 저희 DB 에서 원본을 지웁니다 | `-758` 코드로 확인된 사실만 적는다 |

🔴 **외부 서버에서 언제 지워지는지는 쓰지 않는다.** `-755` 가 확인하지 않았고,
확인 안 된 파기 약속은 지켜지지 않았을 때 되돌릴 수 없다. 대신 그 문장이 들어갈
자리에 TODO 주석과 티켓 링크를 남긴다.

체크박스 **2개를 각각** 받는다. 하나로 묶지 않는다 — 성격이 다른 두 동의다.
둘 다 켜야 업로드 버튼이 열린다.

### 3-7. `components/NftUploadPage.tsx` — `/card/new`

`AuthRouteGuard` 아래다. 발행은 지갑 주소에 묶이므로 비로그인이 들어올 자리가 아니다.

**서버 status 가 화면을 정한다.** 진입 시 `getStatus` 를 한 번 부르고 그 값으로 가른다.

| status | 화면 |
|---|---|
| `null` · `FAILED` · `EXPIRED` | 업로드 폼 (**다시 올릴 수 있다** — 부분 유니크 인덱스가 이 둘을 조건에서 뺐다) |
| `GENERATING` | 진행 패널. 5초 간격 폴링 |
| `DECIDING` | `/card/decide` 로 `replace` |
| `MINTING` · `MINTED` | "이미 발행했습니다" — 업로드 폼을 **그리지 않는다** |

- 폴링은 5초. AI 계약(`docs/ai_api_contract.md` §7-4)이 GPU→BE 폴링을 5초로 잡았고
  화면이 그보다 촘촘해도 볼 것이 없다. 생성 상한은 **180초(잠정)** 이라 안내에 쓴다
- 제출 핸들러는 **진입 시 처리 상태를 한 번 더 확인**한다 (코드 규칙 8)
- 언마운트 시 폴링을 멈춘다. 조회라 `AbortSignal` 을 실어 보낸다
- 비용 안내는 `NFT_MINT_COST` 를 쓴다. 화면에 `1,000` 을 적지 않는다

> ⚠️ 진행 패널과 폴링을 **별도 파일로 빼지 않는다.** -767 이 같은 값을 읽지만 사용처가
> 아직 하나다 (`fe/AGENTS.md` — 공용 컴포넌트는 실제 두 곳 이상에서 쓸 때 분리).
> **-767 이 두 번째 사용처를 만들 때 `hooks/useMintStatus.ts` 로 뺀다.**

### 3-8. 경로와 진입점

`ROUTE_PATHS` 에 셋을 함께 둔다. 업로드 화면이 `DECIDING` 에서 `/card/decide` 로
보내야 하므로 **이 티켓이 그 상수의 첫 소비자**다. `card` 는 -768 이 쓴다.

```ts
card: '/card',            // -768 이 화면을 만든다
cardNew: '/card/new',     // 이 티켓
cardDecide: '/card/decide',  // -767 이 화면을 만든다
```

라우트는 `/card/new` **하나만** 건다. 화면 없는 경로를 미리 열지 않는다.

헤더 링크는 로그인 메뉴에 **"카드 발행" → `/card/new`** 로 건다.
**-768 이 조회 화면을 만들면 그 티켓이 링크를 `/card` 로 옮긴다** (§7 질문 2).

## 4. 검증

FE 전용 테스트 러너가 없다. dev 서버에서 눈으로 확인한다.

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·린트 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` — **MR 직전 한 번씩** |
| 2. 빌드 | `pnpm fe:build` (라우트·env 를 건드리므로 돌린다) |
| 3. 업로드 성공 경로 | mock 어댑터. 사진 선택 → 동의 2개 → 제출 → `GENERATING` 패널 → 8초 뒤 `/card/decide` 로 이동 (그 화면은 아직 없으므로 **404 가 뜨는 것이 정상**이다) |
| 4. 동의 게이트 | 체크박스 하나만 켰을 때 버튼이 잠겨 있다. 키보드로 체크·제출이 된다 |
| 5. 파일 거절 | 6MB 파일 · `.gif` 를 고르면 제출 전에 문구가 뜬다 |
| 6. 이미 발행함 | 목업 상태를 `MINTED` 로 두고 진입 → 업로드 폼이 없고 안내만 보인다 |
| 7. 진행 중 진입 | 목업 상태를 `GENERATING` 으로 두고 직접 URL 진입 → 폼 없이 진행 패널 |
| 8. 오류 경로 | 목업이 409 두 코드와 400 두 코드를 던지게 해 문구가 갈리는지 본다 |
| 9. 레이아웃 | 1200px 컨테이너에서 긴 파일명·긴 오류 문구에 깨지지 않는지 |
| 10. 번들 | `infra/compose/fe.build.args` 값으로 빌드해 `grep -rqF -- '/api/v1' fe/dist/assets` (어댑터 키 누락 시 조용히 빈 번들이 나온다 — `-633`·`-747`) |

🔴 **http 어댑터는 이번에 실제 서버로 확인하지 못한다.** BE 를 띄우고 로그인·업로드까지
가야 하는데 그 환경이 지금 없다. 결과 문서에 **실행하지 못한 검증**으로 명시한다.

## 5. 하지 않을 것

- **-767 · -768 의 화면**. 결과 확인·민팅·서명·조회는 각자의 티켓이다
- **폐기 · 다시 생성 엔드포인트 계약**. `-767` 에서 다룬다 (BE 에 없는 것이 확인됐고,
  `DECIDING` 중에만 필요하므로 이 화면의 범위 밖이다)
- **IPFS 게이트웨이 · `VITE_IPFS_GATEWAY_URL`**. `-768` 이 정한다
- **`API_PREFIX` 상수화**. 조건(3곳)이 이 티켓에서 충족되지만 남의 파일 2개를 건드린다.
  별도 chore 로 남긴다
- **ethers · 지갑**. 이 화면에 서명이 없다. `-767` 부터다
- **디자인 토큰 추가**. `design-system.md` 에 있는 것만 쓴다
- **새 의존성**. 파일 입력은 `<input type="file">` 로 충분하다

## 6. 열린 질문

1. **동의 체크박스를 2개로 나누는 것이 맞나?**
   티켓이 *"동의 문구 두 가지를 넣는다"* 라고만 했다. 성격이 다른 두 동의라 나누는 쪽을
   골랐지만, 가입 흐름(`SignupConsentStep`)과 결이 다르면 맞추겠다.

2. **헤더 진입점을 이 티켓에서 `/card/new` 로 걸고 -768 이 `/card` 로 옮기는 것이 맞나?**
   아니면 헤더를 건드리지 않고 `-768` 이 한 번에 붙이게 둘 수도 있다. 그러면 이번 티켓은
   URL 직접 진입으로만 확인하게 된다.

3. **`MINTED` 상태에서 이 화면에 들어오면 무엇을 보여주나?**
   `-768` 이 카드를 보여줄 화면이라 "내 카드 보기" 링크를 거는 것이 자연스러운데
   그 화면이 아직 없다. 이번에는 안내 문구만 두고 `-768` 이 링크를 더하는 것을 제안한다.
