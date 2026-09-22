# S15P21A503-827 — NFT 발행 오류 코드를 사전에 채우고 413 을 처리한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-827](https://ssafy.atlassian.net/browse/S15P21A503-827) |
| 제목 | [FE] NFT 발행 오류 코드를 사전에 채우고 413 을 처리한다 |
| 브랜치 | `feature/S15P21A503-827-nft-error-codes` (`origin/develop` 기준) |
| 담당 | 이현우 (FE) |
| 상위 에픽 | 티켓에 링크 없음 (NFT 카드 발행 흐름 · S15P21A503-766 계열) |

**완료 기준** (티켓 원문)

1. 네 코드가 사전에 있고 각각 무엇이 잘못됐는지 말한다
2. 413 이 와도 파일 크기 문제라는 것을 사용자가 안다
3. 목업이 문구 없이 코드만 던져도 화면 문구가 제대로 나온다
4. 다른 도메인의 오류 문구를 바꾸지 않는다

---

## 1. 왜 이 작업이 필요한가

NFT 사진 업로드(`POST /users/{userId}/nft-mints`)가 거절되는 길이 여섯인데, 화면이 그중
다섯을 **"요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."** 한 문장으로 뭉갤 수
있는 상태다. 사용자는 사진을 바꿔야 하는지, 기다려야 하는지, 아무것도 할 수 없는지 알 수
없다.

- `client.ts` 의 `ERROR_MESSAGES` 사전에 NFT 업로드 코드가 `NFT_MINT_TEAM_REQUIRED`
  하나뿐이다(S15P21A503-817 이 채웠다). 서버가 문구를 빼면 나머지는 폴백으로 떨어진다.
- nginx 가 내는 **413** 은 봉투가 아니다. `client.ts` 가 `UNEXPECTED_RESPONSE` 로 던지고
  상태 코드에 담긴 *"본문이 너무 크다"* 는 사실이 그 자리에서 버려진다.

### 🔴 티켓 전제 하나가 코드와 다르다

티켓과 조사 노트는 *"실서버는 문구 없이 코드만 준다"* 고 적었다. **네 코드에 대해서는
사실이 아니다.** BE 는 네 곳 모두 `AppException` 에 한국어 문구를 실어 던진다.

| 코드 | BE 문구 | 위치 |
|---|---|---|
| `NFT_IMAGE_UNSUPPORTED_TYPE` | `PNG 또는 JPEG 사진만 올릴 수 있습니다.` | `be/src/modules/nft/nft-image-upload.ts:58-66` |
| `NFT_IMAGE_TOO_LARGE` | `사진은 5MB 이하만 올릴 수 있습니다.` | `be/src/modules/nft/nft-image-upload.ts:124-130` |
| `NFT_ALREADY_MINTED` | `이미 카드를 발행했습니다.` | `be/src/modules/nft/nft-mints.service.ts:644-648` 외 2곳 |
| `NFT_MINT_IN_PROGRESS` | `이미 진행 중인 발행이 있습니다.` | `be/src/modules/nft/nft-mints.service.ts:674-679` |

`all-exceptions.filter.ts:62-63` 의 *"비워 두면 클라이언트가 code 로 문구를 고른다"* 는
**`AppException` 이 아닌 예외**(프레임워크가 만든 것)에 해당하는 규칙이다.

그래도 이 작업은 필요하다. 이유가 셋이다.

1. **사전이 비어 있다는 사실 자체가 위험**이다. BE 가 문구를 빼는 순간(리팩터링·다른
   경로에서 같은 코드를 던짐) 곧바로 폴백이 된다. 옆 도메인(`BET_*` · `CLAIM_*` ·
   `WITHDRAW_*`)이 전부 *"서버가 문구를 실어 주면 그것이 쓰이고, 이 줄들은 문구가 없을
   때와 목업을 위한 폴백"* 이라고 적고 그렇게 채워져 있다. NFT 만 빠져 있다.
2. **413 은 진짜로 폴백으로 떨어진다.** 여기엔 예외가 없다.
3. BE 문구는 **합쇼체**고 NFT 화면은 **요체**다. 지금 배포본에서 업로드가 409 로 막히면
   요체 화면 한가운데 `이미 카드를 발행했습니다.` 가 뜬다.

### ⚠️ 413 은 지금 이 화면에서 도달할 수 없다 (그래도 넣는다)

`checkPhotoFile` 이 5MB 초과 파일을 **고르는 순간** 막고, 그때 제출 버튼이 잠긴다
(`canSubmit`). nginx 상한은 6m 이므로 이 화면에서 나가는 요청은 413 을 받을 수 없다.

넣는 이유: (a) 브라우저 검사는 편의 장치이고 판정의 정본이 아니다, (b) `PHOTO_MAX_BYTES`
가 6m 위로 올라가면 그날부터 413 이 나온다, (c) 413 처리는 `client.ts` 층의 일이라 다음
업로드 화면이 생겨도 그대로 쓰인다. **재현은 목업 스위치로만 가능하다** — 결과 문서에
적는다.

## 2. 현재 상태

| 파일 | 지금 |
|---|---|
| `fe/src/app/api/client.ts` | NFT 코드는 `NFT_MINT_TEAM_REQUIRED` 하나. 봉투 없는 응답은 상태와 무관하게 `UNEXPECTED_RESPONSE` |
| `fe/src/features/nft-cards/adapters/mockNftMintsAdapter.ts` | 네 코드를 **문구를 실어** 던진다. `SEED_STATUS` · `SEED_TEAM_MISSING` 두 개의 개발 스위치가 있다 |
| `fe/src/features/nft-cards/components/NftUploadPage.tsx` | `NFT_MINT_TEAM_REQUIRED` 만 요체로 덮는다(`TEAM_REQUIRED_MESSAGE`). 나머지는 `ApiError.message` 를 그대로 그린다 |

## 3. 🔴 판단 세 가지

### 판단 1 — 413 은 `client.ts` 에서 **코드로만** 바꾸고, 문구는 화면이 정한다

`client.ts` 의 봉투 없는 실패 갈래에서 **413 만** `PAYLOAD_TOO_LARGE` 로 던진다.

```ts
if (!response.ok || !payload) {
  throw new ApiError(response.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'UNEXPECTED_RESPONSE', ...)
}
```

- **선을 어디에 긋나**: *"본문이 상한을 넘었다"* 는 HTTP 가 상태 줄에 실어 보낸 사실이라
  도메인이 아니다. *"사진은 5MB 까지"* 는 도메인이다. 앞의 것만 `client.ts` 가 만들고,
  숫자와 *"사진"* 이라는 말은 `PHOTO_MAX_BYTES` 를 아는 화면이 붙인다.
- 이 계층은 이미 같은 일을 한다 — `NETWORK_ERROR`(0) · `UNEXPECTED_RESPONSE` 는 서버가 준
  코드가 아니라 **이 층이 전송 사실을 코드로 바꾼 것**이다(`app/types.ts` 의
  `ClientErrorCode`). 413 은 그 셋째다.
- **413 하나만 본다.** 상태→코드 표를 새로 만들지 않는다. 지금 필요한 것이 하나뿐인데
  표를 만들면 "아무도 던지지 않는 코드" 가 생긴다(`api_convention.md` §4).
- 사전에 넣는 문구는 도메인을 모르는 한 줄이다: `보낸 내용이 너무 커서 서버가 받지
  못했습니다.`
- **대안(화면에서만 `status === 413` 을 본다)을 버린 이유**: 화면이 HTTP 상태를 직접 읽게
  되고, 다음 업로드 화면이 같은 분기를 다시 쓴다. 코드로 올려 두면 `ApiError.code` 하나만
  보면 된다 — 저장소의 다른 화면이 전부 그렇게 한다.

### 판단 2 — 사전은 합쇼체, 화면은 요체. S15P21A503-817 의 관례를 따른다

- 사전(`client.ts`)에는 **합쇼체**로 넣어 이웃 40여 줄과 말투를 맞춘다.
- 업로드 화면은 **요체**로 덮는다. `TEAM_REQUIRED_MESSAGE` 한 개짜리 상수를
  `UPLOAD_FAILURE_COPY` 라는 코드→문구 표로 바꾸고 `NFT_MINT_TEAM_REQUIRED` 를 그 표의 한
  줄로 옮긴다. **같은 함수 안에서 같은 일을 하는 장치가 둘이 되는 것을 막는다.**
- 🔴 **덮는 것이 선택이 아니라 필수다.** §1 에서 확인했듯 BE 가 합쇼체 문구를 실어 보내고
  그것이 사전보다 우선한다(`ApiError` 생성자). 화면에서 코드로 덮지 않으면 배포본에서는
  사전을 아무리 고쳐도 말투가 그대로다.
- 그래도 사전을 채운다 — 결정 화면(`NftDecidePage`)의 `mint()` 도 `NFT_ALREADY_MINTED` 를
  받고 거기는 `toErrorView` 로 서버 문구를 그대로 그린다. 사전이 그 화면과 "문구 없는
  응답" 의 안전망이다.

### 판단 3 — 목업은 **문구 없이 코드만** 던진다. 대신 사전 문구를 BE 문구에 맞춘다

티켓이 든 S15P21A503-659 의 교훈(*목업이 서버와 다르면 버그를 가린다*)과 §1 의 발견이
정면으로 부딪친다 — 서버는 문구를 **싣는다.** 둘을 같이 만족시킨다.

- 목업은 코드만 던진다 → `ApiError` 가 사전에서 문구를 집는다 → **사전이 실제로
  쓰이므로** 빠졌거나 어색한 줄이 로컬에서 바로 보인다.
- 사전 문구를 **BE 가 던지는 문장 그대로** 쓴다(`이미 카드를 발행했습니다.` 등). 그러면
  목업이 보여주는 것과 서버가 보내는 것이 **같은 문장**이 되어 착시가 생기지 않는다.
- 예외 하나 — `NFT_IMAGE_TOO_LARGE` 의 BE 문구는 `5MB` 라는 숫자를 품고 있다. 사전은
  도메인 상수를 모르는 자리라 숫자를 뺀 문장(`올린 사진이 너무 큽니다.`)을 넣고, 숫자는
  `PHOTO_MAX_BYTES` 를 아는 화면이 붙인다.
- 🔴 **사전에 없는 코드의 문구는 목업에서 빼지 않는다.** `NFT_MINT_NOT_READY` ·
  `NFT_MINT_SIGNATURE_EXPIRED` · `NOT_FOUND`(NFT 맥락 문구)는 이 티켓의 넷이 아니다. 빼면
  그것들이 폴백으로 떨어져 **지금보다 나빠진다.**

## 4. 무엇을 할 것인가 — 파일 단위

### `fe/src/app/api/client.ts`

1. `ERROR_MESSAGES` 의 NFT 블록에 네 줄을 더한다 (합쇼체, BE 문구 기준).
2. 같은 파일 클라이언트 코드 자리에 `PAYLOAD_TOO_LARGE` 한 줄을 더한다.
3. 마지막 throw 를 413 만 갈라내도록 고친다. **기존 항목은 한 줄도 건드리지 않는다.**

### `fe/src/features/nft-cards/adapters/mockNftMintsAdapter.ts`

4. `uploadPhoto` 의 네 `ApiError` 에서 문구 인자를 뺀다. `mint()` 의
   `NFT_ALREADY_MINTED` 도 같이 뺀다(같은 코드가 화면마다 다른 문장이면 안 된다).
5. 개발 스위치 `SEED_UPLOAD_REJECTION` 을 더한다 — `null` 이거나 다섯 코드 중 하나
   (`NFT_IMAGE_UNSUPPORTED_TYPE` · `NFT_IMAGE_TOO_LARGE` · `NFT_ALREADY_MINTED` ·
   `NFT_MINT_IN_PROGRESS` · `PAYLOAD_TOO_LARGE`). 값이 있으면 업로드가 그 코드로 거절된다.
   - **왜 필요한가**: 다섯 갈래가 전부 **평소 흐름으로 닿을 수 없다.** 앞 넷은
     `checkPhotoFile` 과 상태별 리다이렉트가 제출 자체를 막고, 413 은 §1 에서 적었다.
   - **왜 스위치 다섯 개가 아닌가**: `SEED_STATUS` 와 같은 "값 하나짜리" 모양이 이미 이
     파일의 관례고, 불리언 다섯 개면 둘을 동시에 켜는 조합이 생긴다.
   - **`SEED_TEAM_MISSING` 을 흡수하지 않는다**: 남의 티켓(-817)이 쓴 스위치고 그 주석에
     *"BE 워커가 아직 이 코드를 내보내지 않는다"* 는 다른 맥락이 붙어 있다. 최소 변경을
     택하고, 새 스위치 주석에서 옆에 하나 더 있다고 가리킨다.

### `fe/src/features/nft-cards/components/NftUploadPage.tsx`

6. `TEAM_REQUIRED_MESSAGE` 를 `UPLOAD_FAILURE_COPY`(코드→요체 문구)로 넓힌다. 여섯 줄:
   네 코드 + `PAYLOAD_TOO_LARGE` + `NFT_MINT_TEAM_REQUIRED`.
7. `toSubmitFailure` 가 그 표를 본다. `teamRequired` 플래그와 `내 정보로` 링크는
   **그대로 둔다** — 동선을 가르는 유일한 코드라는 -817 의 판단이 여전히 맞다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 린트 | `pnpm --filter fe lint` 한 번, 오류 0 |
| 2. 타입 | `pnpm --filter fe typecheck` 한 번, 오류 0 |
| 3. 번들 | `infra/compose/fe.build.args` 를 export 한 뒤 `pnpm --filter fe build`. 새 문구를 `grep -rqF` 로 `fe/dist/` 에서 찾는다 (사전 문구가 tree-shaking 으로 빠지지 않는지) |
| 4. 눈 확인 | `SEED_UPLOAD_REJECTION` 을 다섯 값으로 하나씩 돌리며 `/card/new` 에서 배너 문구를 본다. 절차를 결과 문서에 적는다 |

⚠️ 4 는 **브라우저를 띄울 수 없는 환경**이면 못 한다. 그때는 결과 문서에 "실행하지 못한
검증" 으로 남긴다.

## 6. 하지 않을 것

- `fe/src/app/api/errorView.ts` — S15P21A503-829 가 동시에 고치고 있다. 읽기만 한다.
- `features/auth` · `features/betting-events` · `features/point-charge` — 같은 이유.
- `ERROR_MESSAGES` 의 **기존 줄**. 한 글자도 바꾸지 않는다(완료 기준 4).
- BE · infra · nginx 설정.
- `fe/src/app/types.ts` 의 `ClientErrorCode` 에 `PAYLOAD_TOO_LARGE` 추가 — 범위 밖 파일이다.
  ⚠️ 그 유니언이 실제로 좁히는 데 쓰이지 않아(`ApiErrorCode` 사용처 0곳) 컴파일은 통과하지만
  **문서로서는 낡은 채로 남는다.** 결과 문서와 보고에 남긴다.
- `NFT_ALREADY_MINTED` · `NFT_MINT_IN_PROGRESS` 에서 **화면을 옮기지 않는다.** BE 주석은
  앞은 발행 버튼을 없애고 뒤는 진행 화면으로 보내라고 하지만, 그것은 문구가 아니라 동선
  변경이라 이 티켓의 범위가 아니다. 결과 문서에 후속으로 적는다.
- `pnpm --filter fe format`.
- 커밋 · push · MR.

## 7. 열린 질문

1. `PAYLOAD_TOO_LARGE` 라는 이름으로 확정해도 되나. HTTP 413 의 표준 이름이고
   `SCREAMING_SNAKE_CASE` 규약에 맞지만, 한 번 배포한 코드는 의미 변경·재사용이 금지라
   (`api_convention.md` §4) 이름을 나중에 바꾸기 어렵다.
2. `app/types.ts` 의 `ClientErrorCode` 를 누가 고칠까 — 이 티켓(범위 밖)인가, 별도 티켓인가.
3. 409 두 코드의 **동선**(발행 버튼 제거 / 진행 화면으로 이동)을 별도 티켓으로 뗄까.
