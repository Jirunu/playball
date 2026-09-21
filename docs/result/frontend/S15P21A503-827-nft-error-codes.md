# S15P21A503-827 결과 — NFT 발행 오류 코드를 사전에 채우고 413 을 처리한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-827](https://ssafy.atlassian.net/browse/S15P21A503-827) |
| 브랜치 | `feature/S15P21A503-827-nft-error-codes` |
| 계획서 | [`docs/plan/frontend/S15P21A503-827-nft-error-codes.md`](../../plan/frontend/S15P21A503-827-nft-error-codes.md) |
| 결과 | NFT 업로드 거절 **일곱** 갈래가 각각 자기 문구를 갖는다. 사전(합쇼체) · 화면(요체) 두 층으로 나눴고, 목업은 문구를 버리고 코드만 던진다 |

---

## 0. 개념 정리 — 문구가 정해지는 순서

이 문서에 계속 나오는 세 층부터 잡는다. **아래로 갈수록 우선순위가 높다.**

```
① 폴백        "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."
               └ client.ts 의 FALLBACK_MESSAGE. 아무것도 못 찾았을 때.

② 사전        client.ts 의 ERROR_MESSAGES[code]
               └ 코드별 한국어 문구. 합쇼체. 저장소 전 화면이 공유한다.

③ 서버 문구   응답 봉투의 error.message
               └ BE 가 실어 보내면 ②를 덮는다 (ApiError 생성자).

④ 화면 문구   NftUploadPage 의 UPLOAD_FAILURE_COPY[code]
               └ 코드를 보고 ②③ 를 통째로 갈아끼운다. 요체. 이 화면에서만.
```

**`ApiError` 는 ③ → ② → ① 순서로 `message` 를 정한다.** 화면이 코드를 보고 다시 덮는
④ 는 그 위에 있다.

### 🔴 조사 전제 하나가 코드와 달랐다

티켓은 *"실서버는 문구 없이 코드만 준다 → 네 코드 전부 폴백으로 떨어진다"* 고 적었다.
**네 코드에 대해서는 사실이 아니다.** BE 는 넷 모두 문구를 실어 던진다.

| 코드 | BE 가 싣는 문구 | 위치 |
|---|---|---|
| `NFT_IMAGE_UNSUPPORTED_TYPE` | `PNG 또는 JPEG 사진만 올릴 수 있습니다.` | `be/src/modules/nft/nft-image-upload.ts:58-66` |
| `NFT_IMAGE_TOO_LARGE` | `사진은 5MB 이하만 올릴 수 있습니다.` | `be/src/modules/nft/nft-image-upload.ts:124-130` |
| `NFT_ALREADY_MINTED` | `이미 카드를 발행했습니다.` | `be/src/modules/nft/nft-mints.service.ts:644-648` · `:722` · `:802` |
| `NFT_MINT_IN_PROGRESS` | `이미 진행 중인 발행이 있습니다.` | `be/src/modules/nft/nft-mints.service.ts:674-679` |

`all-exceptions.filter.ts:62-63` 의 *"비워 두면 클라이언트가 code 로 문구를 고른다"* 는
**`AppException` 이 아닌 예외**(프레임워크가 만든 것)에 적용되는 규칙이다. 우리가 던진
`AppException` 은 문구를 그대로 내보낸다.

그래서 이 작업의 성격이 바뀐다.

- **폴백이 뜨는 것은 413 하나다.** 나머지 넷은 지금도 BE 문구가 뜬다.
- 대신 **말투가 튄다** — 요체 화면 한가운데 `이미 카드를 발행했습니다.` 가 뜬다.
- 사전은 *"서버가 문구를 뺐을 때"* 와 *"목업"* 을 위한 안전망으로 채운다. 옆 도메인
  (`BET_*` · `CLAIM_*` · `WITHDRAW_*`)이 같은 성격으로 채워져 있다.

## 1. 구조 — 무엇이 어디에 생겼나

```
fe/src/
├── app/api/client.ts                              ← 사전 5줄 + 413 갈래
│     ERROR_MESSAGES
│       NFT_IMAGE_UNSUPPORTED_TYPE / NFT_IMAGE_TOO_LARGE
│       NFT_ALREADY_MINTED / NFT_MINT_IN_PROGRESS   (합쇼체, BE 문장에 맞춤)
│       PAYLOAD_TOO_LARGE                           (도메인을 모르는 한 줄)
│     apiRequest() 끝부분
│       봉투 없는 413 → 'PAYLOAD_TOO_LARGE'          (그 외는 UNEXPECTED_RESPONSE 그대로)
│
└── features/nft-cards/
    ├── adapters/mockNftMintsAdapter.ts            ← 문구 제거 + 개발 스위치
    │     UPLOAD_REJECTIONS          코드 → HTTP 상태 표 (5줄)
    │     SEED_UPLOAD_REJECTION      null | 일곱 코드 중 하나
    │     uploadPhoto()              네 ApiError 에서 문구 인자 삭제
    │     mint()                     NFT_ALREADY_MINTED 문구 인자 삭제
    │
    └── components/NftUploadPage.tsx               ← 요체 문구 표
          UPLOAD_FAILURE_COPY        코드 → 요체 문구 (6줄)
          toSubmitFailure()          표를 보고 message 를 덮는다
```

### 코드 일곱이 뜻하는 것

| 코드 | 상태 | 누가 내는가 | 사용자가 할 일 |
|---|---|---|---|
| `NFT_IMAGE_UNSUPPORTED_TYPE` | 400 | BE (헤더 + 시그니처 바이트) | 다른 사진을 고른다 |
| `NFT_IMAGE_TOO_LARGE` | 400 | BE (5MB 초과) | 더 작은 사진을 고른다 |
| `NFT_ALREADY_MINTED` | 409 | BE (계정당 1회 소진) | 없다 — 이미 있는 카드를 본다 |
| `NFT_MINT_IN_PROGRESS` | 409 | BE (진행 중인 발행 있음) | 기다린다 |
| `PAYLOAD_TOO_LARGE` | 413 | **nginx** (`client_max_body_size 6m`) | 더 작은 사진을 고른다 |
| `NFT_GENERATION_BUSY` | 429 | BE (GPU 동시 상한 10) | 잠시 뒤 같은 버튼을 다시 누른다 |
| `NFT_GENERATION_UNAVAILABLE` | 502 | BE (GPU 가 접수 실패) | 잠시 뒤 같은 버튼을 다시 누른다 |

`PAYLOAD_TOO_LARGE` 만 BE 를 거치지 않는다. **nginx 가 만든 기본 HTML 이라 봉투도 `code` 도 없다.**

## 2. 코드 — 파일별로

### 2-1. `fe/src/app/api/client.ts:60-105` — 사전 여덟 줄

NFT 블록에 네 줄을 더하고, 클라이언트 코드로 `PAYLOAD_TOO_LARGE` 를 하나 더했다.

**문구를 BE 문장 그대로 썼다.** 목업은 이제 코드만 던지고 사전에서 문구를 집으므로,
두 문장이 다르면 *목업으로 본 화면*과 *배포본 화면*이 달라진다 — 목업이 버그를 가리는
S15P21A503-659 의 상황이 그대로 재현된다.

예외가 하나다. `NFT_IMAGE_TOO_LARGE` 의 BE 문구는 `사진은 5MB 이하만 올릴 수 있습니다.`
로 **숫자를 품고 있다.** 사전은 `features/nft-cards` 의 `PHOTO_MAX_BYTES` 를 모르는
자리라, 숫자를 여기 적으면 상한이 바뀔 때 조용히 거짓말을 한다. 그래서 숫자를 뺀
`올린 사진이 너무 큽니다.` 를 넣고 숫자는 화면이 붙인다.

`PAYLOAD_TOO_LARGE` 문구에는 *"사진"* 도 용량도 없다 — **무엇을 보냈는지 이 계층은
모른다**(`fe/AGENTS.md`).

### 2-2. `fe/src/app/api/client.ts:270-289` — 봉투 없는 413

```ts
const code = response.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'UNEXPECTED_RESPONSE'
throw new ApiError(code, response.status)
```

**판단: 413 은 `client.ts` 에서 코드로 바꾸고, 문구는 화면이 정한다.**

- *"본문이 상한을 넘었다"* 는 HTTP 가 상태 줄에 실어 보낸 사실이라 도메인이 아니다.
  *"사진은 5MB 까지"* 는 도메인이다. **선을 그 사이에 그었다.**
- 이 계층은 이미 같은 일을 한다 — `NETWORK_ERROR`(0)·`UNEXPECTED_RESPONSE` 도 서버가 준
  코드가 아니라 이 층이 전송 사실을 코드로 바꾼 것이다(`app/types.ts` 의
  `ClientErrorCode`). 413 은 그 셋째다.
- **상태→코드 표를 만들지 않았다.** 봉투 없는 4xx 가 지금은 이것 하나뿐이고, 미리 이름을
  붙이면 아무도 던지지 않는 코드에 화면이 분기를 만든다(`docs/api_convention.md` §4).
- 버린 대안: *화면에서 `status === 413` 을 본다.* 화면이 HTTP 상태를 직접 읽게 되고 다음
  업로드 화면이 같은 분기를 다시 쓴다. 저장소의 다른 화면은 전부 `ApiError.code` 만 본다.

### 2-3. `mockNftMintsAdapter.ts:53-78, 154-182, 222-224` — 문구 제거와 스위치

**판단: 목업은 문구 없이 코드만 던진다.** 그래야 사전이 실제로 쓰이고, 사전에 빠진 줄이
로컬에서 바로 보인다. 서버와 달라지는 문제는 §2-1 에서 사전 문구를 BE 문장에 맞추는
것으로 막았다 — **결과적으로 목업과 서버가 같은 문장을 낸다.**

🔴 **사전에 없는 코드의 문구는 그대로 뒀다.** `NFT_MINT_NOT_READY` ·
`NFT_MINT_SIGNATURE_EXPIRED` · NFT 맥락의 `NOT_FOUND` 는 이 티켓의 넷이 아니다. 빼면
폴백으로 떨어져 **지금보다 나빠진다.**

개발 스위치 `SEED_UPLOAD_REJECTION` 을 더했다. **일곱 갈래가 전부 평소 흐름으로 닿을 수
없기 때문**이다 — 자세한 것은 §4.

- 값 하나짜리(`SEED_STATUS` 와 같은 모양)로 뒀다. 불리언 일곱 개면 둘을 동시에 켜는
  조합이 생긴다.
- `SEED_TEAM_MISSING`(-817)을 흡수하지 않았다. 남의 티켓이 쓴 스위치고 *"BE 워커가 아직
  이 코드를 내보내지 않는다"* 는 다른 맥락이 주석에 붙어 있다. 대신 새 스위치 주석에서
  옆에 하나 더 있다고 가리킨다.

### 2-4. `NftUploadPage.tsx:58-97` — 요체 문구 표

**판단: 사전은 합쇼체로 이웃과 맞추고, 화면에서 요체로 덮는다** (S15P21A503-817 의 관례).

`TEAM_REQUIRED_MESSAGE` 한 개짜리 상수를 코드→문구 표(`UPLOAD_FAILURE_COPY`, 6줄)로
넓히고 `NFT_MINT_TEAM_REQUIRED` 를 그 표의 한 줄로 옮겼다. 같은 함수 안에서 같은 일을
하는 장치가 둘이 되는 것을 막는다.

🔴 **덮는 것이 선택이 아니라 필수다.** §0 에서 봤듯 BE 문구가 사전보다 우선하므로,
화면에서 코드로 덮지 않으면 사전을 아무리 고쳐도 배포본 말투는 그대로다.

두 가지를 지켰다.

- **크기 문구는 `PHOTO_MAX_BYTES` 에서 숫자를 만든다.** `checkPhotoFile` 이 파일을 고르는
  즉시 띄우는 문장과 같은 말이어야 한다 — 같은 제약을 두 문장으로 말하면 한도가 둘인 줄
  안다.
- **표에 없는 코드는 받은 문구를 그대로 쓴다.** 표에 없다고 폴백으로 떨어뜨리면 서버가
  애써 실어 보낸 사유가 사라진다.

`teamRequired` 플래그와 `내 정보에서 구단 고르기` 링크는 그대로다 — **문구가 아니라
동선을 가르는 유일한 코드**라는 -817 의 판단이 여전히 맞다.

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | 통과 (lockfile 변화 없음) |
| `pnpm --filter @app/shared build` | 통과 |
| `pnpm --filter fe lint` (1회) | 통과 — oxlint 오류 0 |
| `pnpm --filter fe typecheck` (1회) | 통과 — `tsc -b` 오류 0 |
| `pnpm --filter fe build` (배포 인자) | 통과 — `index-G_owvdtQ.js` 742.93 kB (gzip 206.13 kB) |

배포 인자는 `infra/compose/fe.build.args` 를 그대로 export 해서 넣었다.

**번들 문자열 확인** (`grep -rqF` · `fe/dist/assets/`) — 새로 쓴 문구가 tree-shaking 으로
사라지지 않았는지 본 것이다.

```
OK  PNG 또는 JPEG 사진만 올릴 수 있습니다.        (사전)
OK  올린 사진이 너무 큽니다.                      (사전)
OK  이미 카드를 발행했습니다.                     (사전)
OK  이미 진행 중인 발행이 있습니다.               (사전)
OK  보낸 내용이 너무 커서 서버가 받지 못했습니다.  (사전)
OK  PAYLOAD_TOO_LARGE                            (코드)
OK  PNG 또는 JPEG 파일만 올릴 수 있어요.          (화면)
OK  이미 카드를 발행하셨어요. 카드는 계정당 …      (화면)
OK  이미 진행 중인 발행이 있어요. …                (화면)
OK  사진이 너무 커서 올리지 못했어요. …            (화면)
OK  "사진 크기는 " / " 까지예요. 더 작은 사진으로 다시 골라 주세요."  (화면·템플릿 조각)
```

마지막 줄은 `${formatFileSize(PHOTO_MAX_BYTES)}` 가 **런타임에 끼는 자리**라 `5MB` 가 통
문자열로 들어 있지 않다. 앞뒤 조각으로 확인했다. 확인 후 `fe/dist/` 는 지웠다.

⚠️ **브라우저로 눈 확인은 하지 못했다.** §4 는 절차만 적은 것이고 실제로 화면을 띄워
본 것이 아니다.

## 4. 🔴 일곱 경우를 눈으로 보는 법 (1분)

**왜 스위치가 필요한가** — 일곱 다 평소 흐름으로 닿을 수 없다.

- **형식·크기 두 개**: `checkPhotoFile` 이 파일을 고르는 순간 막고 제출 버튼이 잠긴다
  (`canSubmit`). 서버까지 갈 일이 없다.
- **409 두 개**: 이미 발행했거나 진행 중이면 `/card/new` 가 다른 화면으로 보낸다
  (`MINTING`·`MINTED` → `/card`, `DECIDING` → `/card/decide`, `GENERATING` → 진행 패널).
  업로드 폼 자체가 뜨지 않는다.
- **413**: 브라우저 검사가 5MB 에서 끊는데 nginx 상한은 6m 이다. **지금 이 화면에서
  나가는 요청은 413 을 받을 수 없다.**

서버 판정이 정본이라 화면은 일곱을 다 처리해야 하고, 그것을 보는 길이 이 스위치뿐이다.

### 절차

1. `fe/.env` 에 `VITE_NFT_MINTS_ADAPTER=mock` 이 있는지 확인한다 (`fe/.env.example` 참고).
2. `fe/src/features/nft-cards/adapters/mockNftMintsAdapter.ts:78` 을 연다.

   ```ts
   const SEED_UPLOAD_REJECTION: keyof typeof UPLOAD_REJECTIONS | null = null
   ```

3. `null` 을 아래 일곱 중 하나로 바꾼다 (따옴표 포함).
4. 저장하면 HMR 로 반영된다. `pnpm fe:dev` 후 `http://localhost:5173/card/new` 로 간다.
5. **아무 PNG·JPEG 사진**(5MB 이하)을 고르고 동의 두 개를 켠 뒤 제출한다.
6. 빨간 배너 문구를 확인한다.

| `SEED_UPLOAD_REJECTION` | 떠야 하는 문구 |
|---|---|
| `'NFT_IMAGE_UNSUPPORTED_TYPE'` | PNG 또는 JPEG 파일만 올릴 수 있어요. |
| `'NFT_IMAGE_TOO_LARGE'` | 사진 크기는 5MB 까지예요. 더 작은 사진으로 다시 골라 주세요. |
| `'NFT_ALREADY_MINTED'` | 이미 카드를 발행하셨어요. 카드는 계정당 한 번만 만들 수 있어요. |
| `'NFT_MINT_IN_PROGRESS'` | 이미 진행 중인 발행이 있어요. 잠시 뒤 다시 들어오시면 진행 상황을 볼 수 있어요. |
| `'PAYLOAD_TOO_LARGE'` | 사진이 너무 커서 올리지 못했어요. 사진 크기는 5MB 까지예요. |

**폴백 문구**(`요청을 처리하지 못했습니다…`)가 뜨면 실패다.

7. ⚠️ **확인이 끝나면 `null` 로 되돌린다.** 켜 둔 채 커밋하면 목업 환경에서 아무도
   사진을 올리지 못한다. 바로 위의 `SEED_TEAM_MISSING`(-817)도 같은 자리를 막으므로 함께
   본다.

### 사전 문구(합쇼체)를 보고 싶다면

위 표는 **화면이 덮은 요체 문구**다. 사전 문구가 제대로 들어갔는지 보려면 화면 표를 잠시
비워야 한다 — `NftUploadPage.tsx:73` 의 `UPLOAD_FAILURE_COPY` 를 `{}` 로 바꾸면 사전
문구가 그대로 뜬다. **확인 후 되돌린다.**

### 목업 밖에서 진짜 413 을 보려면

`VITE_NFT_MINTS_ADAPTER=http` + nginx 를 거치는 환경에서, `PHOTO_MAX_BYTES` 를 7MB 쯤으로
잠시 올리고 6MB 넘는 사진을 올린다. **되돌리는 것을 잊으면 BE 400 과 어긋난다** —
이 값은 BE `NFT_IMAGE_MAX_BYTES` 와 같아야 한다.

## 4-1. 🔴 작업 중 `-759` 가 머지되어 범위가 늘었다 (2026-09-21)

MR 이 열려 있는 동안 [`S15P21A503-759`](https://ssafy.atlassian.net/browse/S15P21A503-759)
(BE NFT 이미지 생성 워커)가 `develop` 에 들어왔다. `fe/src/app/api/client.ts` 의 같은
블록을 건드려 **충돌**이 났고, 해소하면서 다음을 함께 반영했다.

### 무엇이 겹쳤나

`-759` 가 `ERROR_MESSAGES` 에 세 줄을 넣었다 — `NFT_MINT_TEAM_REQUIRED` ·
`NFT_GENERATION_UNAVAILABLE` · `NFT_GENERATION_BUSY`. 이 티켓이 넣는 다섯과 **키가 하나도
겹치지 않아** 양쪽을 순서대로 다 남겼다 (사전 8줄).

### 🔴 새 코드 둘이 이 화면을 지나간다 — 표에 넣었다

`nft-mints.service.ts:492 startGeneration` 이 세 코드를 전부 던진다. 즉
`NFT_GENERATION_BUSY`(429)·`NFT_GENERATION_UNAVAILABLE`(502)도 **업로드 제출 실패로
`toSubmitFailure` 에 도착한다.**

BE 는 이 둘에도 **문구를 실어 보낸다** — 둘 다 합쇼체(`…없습니다.`)다. `ApiError` 가 실려
온 문구를 사전보다 먼저 쓰므로, 표에 넣지 않으면 **요체 화면에 합쇼체 배너가 뜬다.** 이
티켓이 없애려던 바로 그 증상이라 `UPLOAD_FAILURE_COPY` 에 두 줄을 더했다.

### ⚠️ BE 문구를 그대로 쓰지 않은 유일한 자리

| | 문장 | 사용자가 실제로 할 일 |
|---|---|---|
| BE | 잠시 뒤 **사진을 다시 올려** 주세요 | — |
| 화면 | 고른 **사진은 그대로 있으니** 잠시 뒤 다시 올려 주세요 | 버튼만 다시 누른다 |

서버가 원본을 들고 있지 않다는 것(ADR-0014 정정)은 맞지만, **브라우저는 고른 `File` 을
폼 상태에 쥐고 있다** — `handleSubmit` 의 `catch` 는 `file` 을 비우지 않는다. 사진을 다시
고르라고 하면 안 해도 될 일을 시키게 된다.

### 목업 스위치도 일곱으로 늘렸다

`UPLOAD_REJECTIONS` 에 `NFT_GENERATION_BUSY: 429` · `NFT_GENERATION_UNAVAILABLE: 502` 를
더했다. 이 둘은 GPU 서버 사정이라 평소 흐름으로는 더더욱 만들 수 없다.

### 🔴 `-817` 이 남긴 거짓 주석을 정정했다

`mockNftMintsAdapter.ts` 의 `SEED_TEAM_MISSING` 주석이 두 가지를 틀리게 적고 있었다.

1. *"BE 워커(-759)라 아직 붙지 않았다"* → **붙었다** (2026-09-21 머지)
2. *"코드값은 `ai_api_contract.md` §7-2 에 확정돼 있다"* → **§7-2 에 코드 이름이 없다.**
   §7-2 는 *"NULL 이면 GPU 호출 전에 막아야 한다"* 까지만 정하고 **코드·흐름은 BE/FE 가
   정한다(계약 범위 밖)**고 명시한다. 이름이 맞은 것은 결과적으로 그렇게 된 것이고,
   정본은 `be/src/common/errors/codes.ts` 다

## 5. 완료 기준 대조

| 기준 | 상태 |
|---|---|
| 네 코드가 사전에 있고 각각 무엇이 잘못됐는지 말한다 | ✅ `client.ts:82-85` |
| 413 이 와도 파일 크기 문제라는 것을 사용자가 안다 | ✅ `client.ts:288` + `NftUploadPage.tsx:86` |
| 목업이 문구 없이 코드만 던져도 화면 문구가 제대로 나온다 | ⚠️ 코드상 성립하고 번들에도 있다. **브라우저로는 못 봤다** (§6) |
| 다른 도메인의 오류 문구를 바꾸지 않는다 | ✅ 사전 기존 줄 0줄 변경. `errorView.ts` · 다른 feature 폴더 손대지 않음 |

## 6. 아직 안 끝난 것 · 남은 위험

1. **브라우저 확인을 못 했다.** 이 환경에서 화면을 띄워 볼 수 없었다. §4 는 검증된 절차가
   아니라 **적어 둔 절차**다. 배너 줄바꿈·길이(가장 긴 문구가 40자쯤 된다)는 눈으로
   봐야 안다.
2. **`fe/src/app/types.ts` 의 `ClientErrorCode` 가 낡았다.** `'NETWORK_ERROR' |
   'UNEXPECTED_RESPONSE'` 인 채라 `PAYLOAD_TOO_LARGE` 가 빠져 있다. 범위 밖 파일이라
   건드리지 않았다. `ApiErrorCode` 를 실제로 좁히는 데 쓰는 곳이 **한 곳도 없어**
   컴파일은 통과하지만, **문서로서는 틀린 목록이다.** 후속 티켓이 필요하다.
3. **나머지 NFT 코드 넷이 여전히 사전에 없다** — `NFT_MINT_NOT_READY` ·
   `NFT_MINT_INSUFFICIENT_MILEAGE` · `NFT_MINT_SIGNATURE_EXPIRED` ·
   `NFT_MINT_SIGNATURE_INVALID`. 티켓이 지정한 넷이 아니라 손대지 않았다. BE 가 문구를
   실어 보내므로 폴백이 뜨지는 않지만, **결정 화면(`NftDecidePage`)은 그 합쇼체 문구를
   그대로 그린다** — 이 티켓이 업로드 화면에서 고친 말투 문제가 그쪽에 남아 있다.
4. **409 두 개의 동선은 그대로다.** BE 주석은 `NFT_ALREADY_MINTED` 면 발행 버튼을 없애고
   `NFT_MINT_IN_PROGRESS` 면 진행 화면으로 보내라고 한다. 지금은 **문구만** 다르고 둘 다
   업로드 폼에 머문다. 사용자가 새로고침하면 상태 조회가 알아서 제자리로 보내지만,
   화면이 그 길을 안내하지는 않는다. 문구가 아니라 동선 변경이라 이 티켓의 범위 밖으로
   뒀다.
5. **413 은 이 화면에서 도달할 수 없는 방어다** (§4). `PHOTO_MAX_BYTES`(5MB)가 nginx
   상한(6m)보다 낮은 동안은 죽은 분기다. **상한 셋(FE 5MB · BE 5MB · nginx 6m)의 순서가
   깨지는 날** 살아난다 — 그 순서를 지키는 것이 여전히 첫 방어선이다.
6. **사전 문구가 BE 문구와 갈라질 수 있다.** 지금은 같게 맞춰 뒀지만 강제하는 장치가
   없다. BE 쪽 문장을 고치면 이 사전도 같이 고쳐야 한다 (`client.ts:60-80` 주석에 적어
   뒀다).
7. 🔴 **`-759` 가 더한 두 코드를 브라우저로 못 봤다.** 표에 넣은 근거는 BE 소스
   (`nft-mints.service.ts:561,604` 가 던지는 문장)와 `handleSubmit` 이 `file` 을 비우지
   않는다는 코드 확인뿐이다. `SEED_UPLOAD_REJECTION` 을 두 값으로 돌려 보는 절차는 §4 에
   그대로 쓸 수 있다.
8. **BE 와 화면의 문장이 한 자리에서 갈라졌다** (§4-1). 의도한 것이고 이유를 적었지만,
   `-759` 담당자가 모르는 상태다. 리뷰에서 합의가 필요하다.
