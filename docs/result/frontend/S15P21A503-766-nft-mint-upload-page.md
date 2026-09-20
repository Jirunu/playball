# S15P21A503-766 — NFT 카드 발행 사진 업로드 화면

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-766](https://ssafy.atlassian.net/browse/S15P21A503-766) |
| 브랜치 | `feature/S15P21A503-766-nft-mint-upload-page` |
| 계획서 | [`S15P21A503-766-nft-mint-upload-page.md`](../../plan/frontend/S15P21A503-766-nft-mint-upload-page.md) |
| 결과 | **NFT 발행 흐름의 첫 화면(`/card/new`)을 열었다.** feature 하나(`nft-cards`)가 새로 생겼고, 공용 HTTP 계층이 멀티파트를 보낼 수 있게 됐다 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

| 용어 | 뜻 |
|---|---|
| **발행 행** (`nft_mints`) | 사용자가 사진을 올린 순간 서버에 생기는 줄. 생성 → 결정 → 민팅 → 완료가 이 한 줄의 상태 변화다 |
| **관문** | 마일리지를 빼고 이미지를 IPFS 에 올리는 지점. **여기를 지나면 되돌릴 수 없다.** 이 화면보다 **뒤**에 있다 |
| **상태(`status`)** | 발행 행 하나의 현재. 여섯 값 + `null` |
| **`null`** | 여섯 상태에 없다. **"발행을 시작한 적이 없다"** 는 뜻이고, 행이 없는 것이다 |
| **어댑터** | 화면이 서버를 부르는 유일한 통로. `mock`(프론트 내부 가짜) / `http`(진짜 BE) 를 env 로 고른다 |

상태 여섯 값과 이 화면이 하는 일:

```text
             ┌─ 이 화면이 만든다
             ↓
(없음) ─→ GENERATING ─→ DECIDING ─→ MINTING ─→ MINTED
             │              │  ↑        └────→ FAILED
             │              │  └─ 🔴 여기부터 되돌릴 수 없다
             └──────────────┴─→ EXPIRED
```

**이 화면은 되돌릴 수 있는 구간만 다룬다.** 마일리지도 빠지지 않고 IPFS 에도 올라가지
않는다 — 그 둘은 결정 화면(S15P21A503-767)의 민팅에서 한꺼번에 일어난다.

## 1. 구조 — 무엇이 어디에 생겼는가

```text
fe/
├── .env.example                          ← VITE_NFT_MINTS_ADAPTER 추가
├── Dockerfile                            ← 같은 키 ARG + ENV
└── src/
    ├── app/
    │   ├── api/client.ts                 ← FormData 통과 (멀티파트)
    │   ├── routePaths.ts                 ← card · cardNew · cardDecide
    │   ├── routes.tsx                    ← /card/new 라우트
    │   └── components/AppHeader.tsx      ← "NFT 사진 만들기" 링크 (주 메뉴)
    └── features/nft-cards/               🆕 feature 전체
        ├── index.ts                      공개 API (화면 하나)
        ├── model/types.ts                NftMint · 업로드 제약 상수
        ├── api/nftMintsApi.ts            호출 2개 + 런타임 파서
        ├── adapters/
        │   ├── nftMintsAdapterPort.ts    화면이 보는 경계 (메서드 2개)
        │   ├── httpNftMintsAdapter.ts
        │   ├── mockNftMintsAdapter.ts    🔴 시각 기반. 타이머 없음
        │   └── nftMintsAdapter.ts        env 로 하나 고름 (오타면 throw)
        ├── legal/
        │   ├── nftMintConsentCopy.ts     동의 제목 2개
        │   └── NftMintConsentText.tsx    동의 본문 2개 ⚠️ 잠정
        ├── lib/photoFile.ts              파일 사전 검증 (순수함수)
        └── components/NftUploadPage.tsx  /card/new

infra/compose/fe.build.args               ← VITE_NFT_MINTS_ADAPTER=http
```

**건드리지 않은 것**: 다른 feature 전부 · BE · 컨트랙트 · 디자인 토큰(`index.css`).

### 1-1. 부르는 BE 엔드포인트 둘

BE 는 이 티켓 전에 이미 다섯을 다 열어 뒀다. 이 화면은 **둘만** 쓴다.

| 쓰나 | 메서드 · 경로 | 언제 |
|---|---|---|
| ⭕ | `POST /api/v1/users/{userId}/nft-mints` | 사진 제출. **multipart/form-data**, 필드명 `image` |
| ⭕ | `GET  /api/v1/users/{userId}/nft-mints/status` | 진입 시 1회 + 생성 중 5초마다 |
| ❌ | `GET  .../{mintId}/generated-image` | -767 |
| ❌ | `POST .../{mintId}/mint` | -767 |
| ❌ | `POST .../{mintId}/signature` | -767 |

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. `app/api/client.ts` — 멀티파트를 보낼 수 있게

이 파일은 **도메인을 모르는 공용 HTTP 계층**이고 지금까지 JSON 만 보냈다. 두 줄을 고쳤다.

```ts
// 헤더
if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
// 본문
body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
```

🔴 **`Content-Type` 을 "붙이지 않는 것" 이 고치는 것이다.** 멀티파트는 본문 조각을
`boundary` 문자열로 가르는데 그 값은 브라우저가 만든다. 우리가 `multipart/form-data` 만
적어 넣으면 boundary 가 빠져 **서버가 본문을 파싱하지 못한다.** 헤더를 빼면 `fetch` 가
boundary 를 포함한 올바른 값을 채운다.

`FormData` 는 브라우저 표준 타입이지 도메인 지식이 아니라, 이 계층이 도메인을 모른다는
성질은 그대로다 (`fe/AGENTS.md`).

### 2-2. `model/types.ts` — 응답 타입과 화면 타입을 나눈다

지금 둘의 모양이 같다. 그래도 나눠 둔 것은 계약이 바뀔 때 화면까지 흔들리지 않게 하기
위해서다 (코드 규칙 3). `tokenId`·`mintId` 는 **문자열**이다 — uint256·BIGINT 라
`number` 로 다루면 정밀도를 잃는다 (코드 규칙 4).

업로드 제약(5MB · PNG·JPEG · 필드명 `image`)도 여기 있다.
🔴 **BE `nft-image-upload.ts` 와 같은 값이어야 한다.** 어긋나면 화면이 통과시킨 파일이
서버에서 400 이 되거나, 올릴 수 있는 파일을 화면이 막는다.

### 2-3. `api/nftMintsApi.ts` — 상태값의 정본은 `@app/shared`

```ts
function isNftMintStatus(value: unknown): value is NftMintStatus {
  return typeof value === 'string' && (NFT_MINT_STATUSES as readonly string[]).includes(value)
}
```

**여기에 상태 문자열을 다시 적지 않았다.** `betting-events` 가 철자 하나
(`CANCELED` vs `CANCELLED`) 때문에 *"취소된 이벤트가 한 건만 섞여도 목록이 통째로 안
보이는"* 버그를 안고 있다. 공용 배열만 보면 그 자리가 생기지 않는다.

파서는 **`status` 의 `null` 을 살려서** 나른다. 여섯 중 하나로 뭉개면 "시작한 적 없음" 과
"실패했음" 이 같아져 업로드 폼을 보여줄지 말지를 가를 수 없다.

`AbortSignal` 은 조회만 받는다 (코드 규칙 9). 업로드를 끊어도 서버가 만든 발행 행이
사라지지 않아, 실제로 생긴 발행을 사용자에게 못 알려주는 상태가 된다.

### 2-4. `adapters/mockNftMintsAdapter.ts` — 타이머를 쓰지 않는다

목업이 **실제로 움직여야** 폴링 화면을 확인할 수 있다 (FE 에 테스트 러너가 없다).

🔴 **`setTimeout` 으로 상태를 바꾸지 않는다.** 업로드 **시각만 적어 두고** 읽을 때 경과로
계산한다. 타이머로 전이시키면 화면을 떠나는 순간 타이머가 사라져 상태가 `GENERATING` 에
굳는다 — 폴링을 확인하려고 만든 목업이 정작 화면 이동에서 거짓말을 하게 된다.

```text
업로드 후 ~8초       GENERATING
8초 ~ 30분           DECIDING
30분 이후            EXPIRED
```

목업도 **`parseNftMintResponse` 를 거친다** (코드 규칙 3). 우회하면 검증되지 않은 모양이
화면에 닿고, 연동하는 날 그 차이가 드러난다.

파일 크기·형식 거절과 409 두 코드도 서버와 같은 코드로 던진다 — 화면의 오류 분기를
목업으로 확인할 수 있어야 한다.

**`SEED_STATUS` 개발 스위치**가 하나 있다. `MINTED`·`FAILED` 같은 분기는 시간 전이만으로는
닿을 수 없어서다(거기까지 가려면 민팅이 필요하고 그것은 -767 이 만든다). **커밋 시점에
`null` 이다.**

⚠️ **브라우저를 새로고침하면 목업이 비어 "발행한 적 없음" 으로 돌아간다.** 메모리에만 있어서다.
다른 목업 어댑터도 같고, 이 때문에 저장소를 쓰는 목업을 새로 만들지는 않았다.

### 2-5. `components/NftUploadPage.tsx` — 서버 status 가 화면을 정한다

프론트가 자기 판단으로 단계를 정하지 않는다. 진입할 때마다 현재 상태를 읽고 그 값으로
가른다 — 새로고침·직접 진입·뒤로가기가 전부 같은 결과가 된다.

| status | 화면 |
|---|---|
| `null` | 업로드 폼 |
| `FAILED` · `EXPIRED` | 업로드 폼 + **왜 다시 올리게 됐는지** 알려주는 한 줄 |
| `GENERATING` | 진행 패널 + 5초 폴링 |
| `DECIDING` | `/card/decide` 로 `replace` |
| `MINTING` · `MINTED` | `/card` 로 `replace` |

`FAILED`·`EXPIRED` 에서 다시 올릴 수 있는 것은 **BE 의 부분 유니크 인덱스가 그 둘을
조건에서 뺐기 때문**이다. 화면이 임의로 허용하는 것이 아니다.

```sql
CREATE UNIQUE INDEX nft_mints_user_active_unique
    ON nft_mints ("userId") WHERE "status" IN ('GENERATING', 'DECIDING');
```

**폴링은 `setInterval` 이 아니라 끝나면 다음을 잡는 `setTimeout` 사슬**이다. 응답이 폴링
간격보다 느릴 때 interval 은 요청을 겹쳐 쌓지만 사슬은 그럴 수 없다. 폴링 실패는 오류
화면으로 떨어뜨리지 않고 다음 차례로 넘긴다 — 한 번 실패한 것과 화면을 못 그리는 것은 다르다.

폴링 effect 의 의존성이 `status` 라 **업로드 직후에도 저절로 켜진다.** 제출 핸들러가
타이머를 따로 챙기지 않는다.

제출 핸들러는 진입 시 처리 상태를 한 번 더 본다 (코드 규칙 8).

**진행률을 보여주지 않는다.** 서버가 주는 것은 `GENERATING` 하나뿐이고, 없는 진행률을
지어내면 멈춘 막대가 고장으로 읽힌다. 대신 기다릴 만한 시간의 상한을 말한다.

### 2-6. `legal/` — 동의 두 가지, 그리고 ⚠️ 잠정인 것

체크박스 **2개를 각각** 받고, 둘 다 켜야 버튼이 열린다. 하나로 묶지 않은 것은 사용자가
감수하는 것이 서로 다르기 때문이다.

**본문을 접지 않았다.** 가입 동의(`SignupConsentStep`)는 약관 전문이 길어 `<details>` 로
접었지만, 여기 두 글은 세 문장씩이고 **읽지 않으면 되돌릴 수 없는 내용**이다. 접으면
펼치지 않는 사람이 대부분이라는 것이 그쪽 주석에 이미 적혀 있다.

| 동의 | 문구 | 근거 |
|---|---|---|
| 영속성 | 이미지가 IPFS 에 영구히 올라가고, 보관을 중단해도 주소를 아는 사람은 계속 가져갈 수 있다 | **ADR-0014 §맥락 ② — 확정** |
| 외부 전송 | 원본 사진이 외부 GPU 서버로 전송되고, 생성이 끝나면 **우리 DB 에서** 지운다 | `-758` 코드로 확인 |

🔴 **외부 서버에서 언제 지워지는지는 쓰지 않았다.**
[S15P21A503-755](https://ssafy.atlassian.net/browse/S15P21A503-755)(원본 사진의 GPU 서버
보관·파기 정책 확인)가 아직 착수 전이고, **확인되지 않은 파기 약속은 어긋났을 때 되돌릴
방법이 없다.** 지금은 "외부 서버의 보관 정책은 확인 중이에요" 로 두고, 그 자리에 TODO 와
티켓 링크를 남겼다. `-755` 가 끝나면 **이 파일 하나만** 고치면 된다.

### 2-7. 담당자 피드백 반영 (2026-09-20)

첫 구현 뒤 받은 지적 셋을 반영했다.

| 지적 | 반영 |
|---|---|
| 메뉴 위치가 틀렸다 | 로그인 묶음(내 베팅 옆) → **주 메뉴 `이벤트 응모` 바로 오른쪽** |
| 메뉴 이름 | `카드 발행` → **`NFT 사진 만들기`**. 화면 `h1` 도 같은 말로 맞췄다 |
| 단위가 `MLG` 였다 | **`M`**. 헤더 자산 칩(`1,200 M`)·응모 단가(`응모권 1장 100 M`)와 같다 |

**주 메뉴로 옮긴 것이 자리 이상의 의미가 있다.** 로그인 묶음(내 베팅·내 정보)은 *이미 한
일을 돌아보는* 자리이고, 이것은 베팅·응모와 같은 **하러 가는** 행동이다.

⚠️ 이 경로는 `AuthRouteGuard` 아래라 **비로그인이 누르면 로그인 화면으로 간다.** 감추지
않은 것은 `베팅하기` 와 같은 판단이다 — 목록은 누구나 보지만 실제 행동에는 로그인이
필요하고, 메뉴에서 감추면 그런 기능이 있다는 것 자체를 알 수 없다.

⚠️ `NFT 사진 만들기` 는 옆 둘(`베팅하기` 4자 · `이벤트 응모` 6자)보다 길다.
S15P21A503-532 가 `응모 이벤트 참여`(9자)를 줄인 이유가 이 자리의 스캔성인데, `발행`·
`민팅` 은 이 서비스에서 처음 보는 말이라 **무엇을 하는 메뉴인지가 먼저**라고 보고
담당자가 이 이름으로 정했다.

비용 카드도 **응모 상세(`RaffleDetailPage`)의 지표 카드와 같은 규격**으로 다시 짰다 —
`dt` 는 `body-sm/n-400`, 숫자는 `metric-md/navy/tabular-nums`, 단위는 그보다 작고 가벼운
`body-sm/n-500`. 카드 안에 있던 `h2` 를 없앤 것은 그쪽이 `dt` 라벨만으로 카드를 세우기
때문이고, "지금 빠지지 않아요" 안내는 **카드 밖**으로 내렸다 — 카드는 *읽을 것*(가격표)
이고 그 줄은 값이 언제 움직이는지에 대한 안내다 (S15P21A503-708 과 같은 가름).

**두 값의 크기를 같게 뒀다** — 한쪽만 크면 견주는 값이 아니라 주·부로 읽힌다.

## 3. 검증 결과

### 3-1. 명령

```text
pnpm --filter @app/shared build     ✅ (typecheck 전에 필요 — dist 가 gitignore)
pnpm --filter fe lint               ✅ oxlint 경고 0
pnpm --filter fe typecheck          ✅ tsc -b 통과
pnpm --filter fe build              ✅ 720.89 kB (gzip 200.24 kB)
grep -rqF -- '/api/v1' fe/dist/assets   ✅ 번들 표지 확인
```

빌드는 **`infra/compose/fe.build.args` 값을 실제로 export 해서** 돌렸다 (CI 재현).
내 `.env`(전부 `mock`)로 구우면 CI 와 다른 것을 검증하게 된다.

번들 720KB 는 정상 범위다. 어댑터 키가 빠졌을 때 나오는 **죽은 번들(221~284KB)** 이
아니다 (S15P21A503-633 · -747).

### 3-2. 브라우저 (dev 5175, `VITE_NFT_MINTS_ADAPTER=mock`)

| 확인한 것 | 결과 |
|---|---|
| 비용·1회 안내가 폼 위에 있다 | ✅ `1,000 M` · `1회` · "지금 빠지지 않아요" |
| 동의 게이트 | ✅ 0개 잠김 → 1개만 켜도 **여전히 잠김** → 2개 켜야 열림 |
| 6MB 파일 | ✅ `사진 크기는 5MB 까지예요. 고른 파일은 6MB 예요.` + 버튼 잠김 |
| `.gif` | ✅ `PNG 또는 JPEG 파일만 올릴 수 있어요.` |
| 정상 파일(300KB) | ✅ `my-face.png · 300KB` |
| 업로드 제출 | ✅ 즉시 생성 패널로 바뀜 |
| 폴링 전이 | ✅ 8초 뒤 `DECIDING` 감지 → `/card/decide` 로 이동 (**404 가 정상** — -767 이 만든다) |
| `MINTED` 진입 | ✅ `/card` 로 이동 (**404 가 정상** — -768 이 만든다) |
| `FAILED` 진입 | ✅ 폼 + "지난번 발행이 끝내 실패했어요. 마일리지는 돌려드렸고…" |
| `EXPIRED` 진입 | ✅ 폼 + "지난번 결과는 30분이 지나 사라졌어요." |
| 콘솔 오류 | ✅ 새 탭에서 0건 |

`MINTED`·`FAILED`·`EXPIRED` 는 `SEED_STATUS` 를 잠시 켜서 확인했고 **`null` 로 되돌렸다.**

### 3-3. 확인 중에 잡은 것

- **`0MB` 로 보이던 파일 크기.** 300KB 사진이 `my-face.png · 0MB` 로 나왔다. MB 로만 쓰면
  1MB 미만이 전부 0 이 되어 파일을 제대로 고른 것인지 알 수 없다 → 1MB 미만은 KB 로 쓴다.
- **`.env.example` 주석이 사실과 달랐다.** *"새로고침해도 전이가 이어진다"* 고 적었는데,
  목업이 메모리에만 있어 전체 새로고침에서는 초기화된다. 시각 기반 계산이 지켜 주는 것은
  **화면 이동**까지다 → 주석을 정정했다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 🔴 실행하지 못한 검증 — http 어댑터

**실제 백엔드로 한 번도 부르지 못했다.** BE 를 띄우고 로그인해서 사진을 올리는 환경이
지금 없다. 검증은 전부 목업이다. 특히 **멀티파트가 실제 서버에서 파싱되는지**는 확인되지
않았다 — 코드로 근거를 댔지만(§2-1) 실측이 아니다. BE 가 붙는 시점에 이것부터 본다.

409 `NFT_MINT_IN_PROGRESS` 문구도 화면에 띄워 보지 못했다. 화면이 그 상태를 먼저 감지해
이동시켜 버려서, 이 코드가 나오려면 **다른 탭에서 동시에 올리는 경합**이 필요하다.

### 4-2. 완료 기준 대비

네 개를 전부 채웠다. 다만 2번이 **잠정 문구**다 (§2-6) — `-755` 가 끝나야 확정된다.
티켓 원문도 *"외부 전송 동의 문구의 정확한 내용은 -755 확인 결과를 따른다"* 고 적었다.

### 4-3. 일부러 넣지 않은 것

- **사진 미리보기.** `URL.createObjectURL` 로 6줄이면 되지만 티켓이 요구하지 않았고,
  실제 확인 지점은 **생성된 결과를 보여주는 -767** 이다. 필요하면 그때 함께 판단한다.
- **마일리지 잔액 표시.** 완료 기준은 *"비용이 든다는 것"* 이고 잔액은 요구하지 않았다.
  잔액을 읽으려면 `MyBalance` 에 마일리지가 없어 프로필(개인정보 포함)을 불러와야 한다.
  잔액 부족은 어차피 **-767 의 민팅**에서 422 로 갈린다.
- **진행 패널·폴링 훅 분리.** -767 이 같은 값을 읽지만 지금 사용처가 하나다. **-767 이 두
  번째 사용처를 만들 때 `hooks/useMintStatus.ts` 로 뺀다.**

### 4-4. 뒤 티켓이 이어받아야 하는 것

| | 누가 |
|---|---|
| `/card` · `/card/decide` 라우트 — 지금 그리로 보내면 **404** | -768 · -767 |
| 조회 화면이 생기면 주 메뉴 링크의 목적지를 다시 본다 | -768 |
| 어댑터 포트에 `mint`·`submitSignature` 더하기, 잔액 신호 보내기 | -767 |
| **폐기·다시 생성** — BE 에 엔드포인트가 없다. 계약 초안을 -767 이 만든다 | -767 |

### 4-5. 별도 chore 로 남긴 것

`/api/v1` 접두사가 이 티켓으로 **3번째 파일**이 됐다 (`authApi` · `adminBettingEventsApi` ·
`nftMintsApi`). `.claude/CLAUDE.md` 가 *"3곳이 되면 `client.ts` 로 뺀다"* 고 적어 둔 조건이
충족됐다. 남의 파일 2개를 건드리는 변경이라 이 티켓에서 하지 않았다.

## 5. 팀에 알릴 것 — 환경 변수가 늘었다

`fe/.env` 는 gitignore 라 **각자 한 줄을 직접 추가해야 한다.** 없으면 어댑터 선택자가
던져서 **앱이 아예 로드되지 않는다.**

```dotenv
VITE_NFT_MINTS_ADAPTER=mock
```

배포 쪽은 `infra/compose/fe.build.args` 에 `http` 로 이미 넣어 뒀다.
