# S15P21A503-875 결과 — NFT 카드 업로드에 성별 선택 필드 추가

| | |
|---|---|
| 티켓 | [S15P21A503-875](https://ssafy.atlassian.net/browse/S15P21A503-875) |
| 브랜치 | `feature/S15P21A503-875-nft-upload-gender-field` (`origin/develop` `4136e968` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-875-nft-upload-gender-field.md`](../../plan/frontend/S15P21A503-875-nft-upload-gender-field.md) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |

**한 줄 결과** — 사진 업로드 화면에 성별 라디오 한 묶음을 넣고, 고른 값을 업로드 요청의
`gender` 칸에 실어 보낸다. 고르기 전에는 제출 버튼이 잠긴다.

---

## §0 개념 정리

이 문서를 읽으려면 용어 넷이 필요하다.

| 말 | 뜻 |
|---|---|
| **발행(mint)** | 카드 이미지를 NFT 로 만들어 체인에 올리는 것. *업로드 → 생성 → 결정 → 민팅* 네 단계이고 마지막만 되돌릴 수 없다 |
| **GPU 서버** | 카드 그림을 실제로 그리는 외부 서버. 우리 백엔드(EC2)와 **다른 기계**다. BE 가 사진을 보내면 아바타를 만들어 돌려준다 |
| **어댑터** | 화면과 HTTP 사이의 경계. 화면은 `fetch` 를 모르고 어댑터 싱글턴만 부른다. `mock`/`http` 를 환경 변수로 갈아 끼운다 |
| **`team_key`** | GPU 에 "어느 구단 유니폼을 입힐지" 알려주는 값. `users.supportedTeam` 에서 **BE 가 읽어서** 보낸다 |

이 티켓이 다루는 `gender` 는 `team_key` 의 짝이다 — GPU 가 그림을 그릴 때 쓰는 값이라는 점에서
같고, **출처가 다르다**는 점에서 갈린다.

## §1 왜 필요했나

GPU 계약(`docs/ai_api_contract.md` §7-2)의 `POST /nft/generate` 에 필수 `gender`(`male`·`female`)가
추가됐다. 짝 티켓 [S15P21A503-873](https://ssafy.atlassian.net/browse/S15P21A503-873) 의 표현으로는
*"기존 요청은 400으로 실패한다"* — BE 가 `gender` 없이 GPU 를 부르면 생성 자체가 안 된다.

**BE 는 그 값을 스스로 채울 수 없다.**

```
team_key   ← users.supportedTeam      (DB 에 정본이 있다.  BE 가 조회해서 채운다)
gender     ← ???                      (users 에 성별 칼럼이 없다)
```

그래서 값이 **업로드 요청에 실려 와야 하고**, 그것을 받는 화면이 `/card/new` 하나다.
이 티켓이 그 입력을 만든다.

> 회원 정보에 성별을 저장하지 않고 업로드할 때마다 고르게 한 것은 `-873` 이 잡은 방향이다.
> 스키마 변경은 이 티켓 범위가 아니다.

## §2 구조 — 무엇이 어디에 생겼나

### 2-1. 바뀐 파일

성별 값 하나가 화면에서 HTTP 본문까지 내려가는 길이라, 경계를 이루는 파일이 전부 한 칸씩 넓어졌다.
**파일마다 한 줄에서 세 줄씩**이고 새 파일은 없다.

```
fe/src/features/nft-cards/
├─ model/types.ts                     ← 허용값·칸 이름 정의          (+26)
├─ api/nftMintsApi.ts                 ← FormData 에 싣는다           (+11 −3)
├─ adapters/
│  ├─ nftMintsAdapterPort.ts          ← 인터페이스 넓힘              (+4 −1)
│  ├─ httpNftMintsAdapter.ts          ← 그대로 전달                  (+3 −2)
│  ├─ mockNftMintsAdapter.ts          ← 받기만 하고 안 쓴다          (+7 −1)
│  └─ nftMintsAdapter.ts              ← 싱글턴 전달                  (+1 −1)
└─ components/NftUploadPage.tsx       ← 선택 UI · 제출 조건          (+81 −5)
```

### 2-2. 값이 흐르는 길

화면은 `fetch` 를 모른다 (코드 규칙 1). 그래서 인자 하나를 늘리는 데 경계를 네 번 지난다.

```
UploadForm  (useState<NftCardGender | null>)
   │  gender
   ▼
nftMintsAdapter.uploadPhoto(userId, file, gender)     ← 싱글턴 (adapters/nftMintsAdapter.ts)
   │
   ├─ http →  HttpNftMintsAdapter  →  api/nftMintsApi.ts
   │                                    FormData { image: File, gender: 'male' | 'female' }
   │                                    POST /api/v1/users/{id}/nft-mints
   └─ mock →  MockNftMintsAdapter   (받기만 하고 버린다)
```

**중간에 값을 흘릴 자리가 없다.** 싱글턴(`nftMintsAdapter.ts`)이 인자를 하나씩 손으로 옮겨
적는 전달 객체라, 거기서 `gender` 를 빠뜨리면 타입 오류가 난다. 실제로 이 작업 중 그 파일을
한 번 놓쳤고 `tsc` 가 잡았다.

### 2-3. 화면에서의 자리

```
지난 결과 안내 (있을 때만)
응원 구단 안내            ← 서버가 정하는 값. 화면은 읽기만
발행 비용 / 횟수
┌────────────────┐
│ 사진 고르기      │       ← 사용자가 고르는 값 ①
└────────────────┘
┌────────────────┐
│ 성별 고르기      │       ← 사용자가 고르는 값 ②  ★ 새로 생긴 것
└────────────────┘
동의 두 가지               ← 되돌릴 수 없는 구간으로 가는 마지막 관문
[ 사진 올리고 이미지 만들기 ]
```

사진 바로 아래에 둔 것은 둘이 같은 부류이기 때문이다 — **무엇이 만들어지는지를 정하는 입력**.
동의는 관문이라 그 뒤로 미루지 않았다.

## §3 코드 — 파일별로

### 3-1. `model/types.ts` — 허용값

```ts
export const GENDER_FIELD_NAME = 'gender'
export const NFT_CARD_GENDERS = ['male', 'female'] as const
export type NftCardGender = (typeof NFT_CARD_GENDERS)[number]
```

- 배열을 `as const` 로 두고 타입을 거기서 **뽑아낸다**. 값과 타입을 따로 적으면 둘이 어긋날 수
  있는데, 이렇게 두면 `NFT_CARD_GENDERS` 에 하나를 더 넣는 순간 타입도 따라 넓어진다. 화면의
  라디오도 이 배열을 `map` 해서 그리므로 **선택지가 세 개가 되는 날 고칠 곳이 이 한 줄**이다.
- `GENDER_FIELD_NAME` 을 상수로 둔 것은 옆에 이미 `PHOTO_FIELD_NAME` 이 같은 방식으로 있어서다.
  이름을 두 곳에 적지 않는다.

**`@app/shared` 가 아니라 FE 에 둔 이유**는 계획서 §6-1 에서 사용자 확인을 받은 결정이다.
요약하면 — `packages/shared` 는 BE 도 쓰는 공용 패키지인데 `-873` 이 아직 시작 전이라 먼저
손대면 두 티켓이 같은 파일에서 만난다. `male`·`female` 둘은 GPU 계약이 정한 고정값이라
`betting-events` 가 겪은 `CANCELED`/`CANCELLED` 류의 철자 사고가 날 여지도 작다.
BE 가 공용 상수를 올리면 FE 는 import 한 줄만 바꾼다.

### 3-2. `api/nftMintsApi.ts` — 본문에 싣기

```ts
export async function uploadPhoto(userId, file, gender: NftCardGender): Promise<NftMint> {
  const body = new FormData()
  body.append(PHOTO_FIELD_NAME, file)
  body.append(GENDER_FIELD_NAME, gender)
  …
}
```

멀티파트인 것은 원래부터다 (BE 가 Express 본문 한도 100KB 를 전역으로 풀지 않으려고 그렇게
받는다). `Content-Type` 은 **여전히 붙이지 않는다** — 붙이면 boundary 가 빠져 서버가 본문을
파싱하지 못한다. 그 판단은 `app/api/client.ts` 가 한다.

### 3-3. 어댑터 넷

| 파일 | 한 일 |
|---|---|
| `nftMintsAdapterPort.ts` | 인터페이스에 `gender` 추가. 나머지 셋이 여기에 맞춰진다 |
| `httpNftMintsAdapter.ts` | 그대로 넘긴다 |
| `nftMintsAdapter.ts` | 싱글턴 전달 객체. `(userId, file, gender) => base.uploadPhoto(...)` |
| `mockNftMintsAdapter.ts` | **`_gender` 로 받고 쓰지 않는다** |

목업이 `gender` 를 검사하지 않는 것은 의도다. 타입이 이미 두 값으로 좁혀 놓아서 런타임 검사를
넣으면 **일어날 수 없는 상황에 대한 예외 처리**가 된다 (CLAUDE.md 2-2). 허용 범위 밖 입력을
거절하는 것은 `-873` 이 말한 대로 API 경계의 일이다.

> `_` 접두사는 `tsconfig.app.json` 의 `noUnusedParameters: true` 때문이다.

### 3-4. `components/NftUploadPage.tsx`

**① 상태 — 기본값을 넣지 않는다**

```ts
const [gender, setGender] = useState<NftCardGender | null>(null)
```

`male` 을 미리 골라 두면 "고르지 않았다" 와 "고랐다" 가 구분되지 않는다. 완료 기준의
*"선택 전에는 제출할 수 없고"* 가 성립하려면 `null` 이 있어야 한다.

**② 제출 조건 — 두 곳에서 본다**

```ts
const canSubmit = file !== null && fileError === null && gender !== null &&
                  agreedPermanence && agreedTransfer && !teamMissing

// handleSubmit 진입부
if (submitting || file === null || gender === null || !canSubmit) return
```

`canSubmit` 안에 이미 있는 조건을 `handleSubmit` 에서 다시 적는 것은 **타입 때문**이다. 이 줄을
지나야 `gender` 가 `NftCardGender` 로 좁혀져 어댑터에 넘어간다. `file` 이 원래 같은 이유로 같은
자리에 있었고, 그 옆에 한 칸 붙였다.

**③ UI — 카드는 `div` 가, 묶음과 잠금은 `fieldset` 이**

```jsx
<div className={CARD}>
  <fieldset disabled={teamMissing}>
    <legend className="text-body font-medium">성별 고르기</legend>
    <p className="mt-1 text-body-sm ...">AI 가 카드 이미지를 만들 때 써요.</p>
    <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
      {NFT_CARD_GENDERS.map((value) => ( … <input type="radio" … /> … ))}
    </div>
  </fieldset>
</div>
```

- 🔴 **`CARD` 를 `fieldset` 에 직접 걸지 않았다.** 테두리가 있는 `fieldset` 은 브라우저가
  `legend` 자리에서 테두리를 끊어 놓는다. 둥근 카드 윗변이 파인 것처럼 보여서, 카드는 바깥
  `div` 가 그리고 `fieldset` 은 묶음과 잠금만 맡는다.
- `disabled={teamMissing}` — 사진 입력·동의 묶음과 같은 규칙이다 (S15P21A503-841). 구단을 안
  고른 상태에서는 어차피 올릴 수 없다.
- **라디오 동그라미를 감추지 않는다.** 색만으로 선택을 알리면 색을 구분하지 못하는 사용자에게
  아무것도 전달되지 않는다 — `EventOddsPanel` 이 같은 판단을 적어 뒀다.
- `name` 은 `useId()` 로 만든다. 한 화면에 폼이 둘 생겨도 서로의 선택을 빼앗지 않는다.

**④ 문구 — 전송값과 보이는 말을 가른다**

```ts
const GENDER_LABELS: Record<NftCardGender, string> = { male: '남성', female: '여성' }
```

`male` 을 화면에 그대로 내보낼 수 없고, 반대로 `남성` 을 보내면 생성이 400 이 된다.

설명줄을 *"AI 가 카드 이미지를 만들 때 써요."* 로 쓴 것은 **회원 정보를 요구하는 칸으로 읽히지
않게** 하기 위해서다. 이 값은 사용자의 신원이 아니라 그림의 생김새를 정하는 생성 파라미터다.

## §4 검증 결과

### 4-1. 명령 (저장소 루트)

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm --filter fe lint` | 통과 (oxlint, 경고 0) |
| `pnpm fe:build` | 통과 (517 modules, 615ms) |

`fe:build` 의 *"chunks are larger than 500 kB"* 경고는 **이 변경 전부터 있던 것**이다.

> FE 전용 테스트 러너는 없다. 아래 화면 확인이 그 자리를 대신한다.

### 4-2. 화면 (`pnpm --filter fe exec vite --port 5176`, 목업 어댑터 · `yebin`/`dohyun` 계정)

| 확인한 것 | 결과 |
|---|---|
| 자리 | 사진 카드 아래 · 동의 묶음 위에 렌더된다 |
| 카드 모양 | `fieldset` 테두리 `0px`, 카드 테두리 `1px` → **legend 로 인한 테두리 끊김 없음** |
| **선택 전 제출 불가** | 사진 + 동의 둘을 다 채워도 `submitDisabled: true` |
| **고르면 열린다** | `남성` 클릭 직후 `submitDisabled: false` |
| 기존 흐름 유지 | 제출하면 `이미지를 만들고 있어요…` 패널로 넘어간다 |
| 구단 미선택 잠금 | `dohyun`(`supportedTeam: null`) 계정에서 라디오 둘 다 `:disabled`, 동의 체크박스도 함께 잠김 |
| 375px | `document.scrollWidth === clientWidth === 375` — 가로 넘침 없음. 라디오 두 개가 한 줄에 들어간다 |

### 4-3. 요청 본문 — 실제로 실리는지

`http` 어댑터로 바꾼 뒤 브라우저에서 `window.fetch` 를 가로채 본문을 읽었다.
**요청은 백엔드에 닿지 않는다** — 공유 개발 DB 에 발행 행을 만들지 않으려고 가로챈 자리에서
가짜 201 을 돌려줬다.

```
POST http://localhost:3000/api/v1/users/user_001/nft-mints
  image   File(name=me.png, type=image/png, size=70)
  gender  female
  headers {"Authorization":"Bearer …"}      ← Content-Type 없음 (boundary 는 브라우저가 붙인다)
```

완료 기준의 *"선택한 값이 요청에 포함되며"* 를 이것으로 확인했다.

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. 이 티켓만으로는 생성이 돌지 않는다

짝 티켓 [S15P21A503-873](https://ssafy.atlassian.net/browse/S15P21A503-873) (`해야 할 일`)이
`gender` 를 받아 GPU 로 넘겨야 한다. **둘 다 머지돼야 기능이 성립한다.**
지금 상태로 배포하면 BE 가 모르는 필드를 하나 더 받을 뿐이고, 생성은 여전히 `gender` 없이
나가 400 이 된다.

### 5-2. 칸 이름 `gender` 의 근거가 티켓 본문뿐이다

BE 코드가 아직 없어 대조하지 못했다 (`grep` 결과 저장소 전체에 `gender` 문자열이 없었다).
이름이 어긋나면 연동 시점에 400 이 되고, 고칠 곳은 `GENDER_FIELD_NAME` 한 줄이다.

### 5-3. 잘못된 `gender` 에 대한 화면 문구가 없다

`-873` 이 *"누락·허용 범위 밖 입력이 API 경계에서 거절"* 되게 만든다고 했지만 **그 거절 코드가
아직 정해지지 않았다.** 화면이 제출 전에 막으므로 정상 경로에서는 안 생기고, 지금은
`client.ts` 의 폴백 문구가 받는다. 코드가 정해지면 `UPLOAD_FAILURE_COPY` 에 한 줄이 필요할 수
있다 — **`-873` 이 끝난 뒤 확인할 항목.**

### 5-4. 작업 중 발견한 것 (이 티켓에서 고치지 않음)

- **로컬 `fe/.env` 에 `VITE_RAFFLE_ENTRIES_ADAPTER` 가 없어 앱이 부팅에서 죽었다.** develop 에
  새로 생긴 키인데 `.env` 는 gitignore 라 따라오지 않는다. 확인하려고 내 `.env` 에만 추가했고
  (`.env.example` 기본값 `mock`), 커밋 대상이 아니다. **다른 팀원도 develop 을 당기면 같은 일을
  겪는다** — 각자 `fe/.env.example` 과 대조해 키를 채워야 한다.

### 5-5. 하지 않은 것

- `docs/ai_api_contract.md` §7 갱신 — `-873` 의 완료 기준에 들어 있다. 같은 문단을 둘이 고치면
  충돌한다
- `users` 스키마에 성별 추가 — BE·DB 영역
- `@app/shared` 수정 — §3-1 참고
