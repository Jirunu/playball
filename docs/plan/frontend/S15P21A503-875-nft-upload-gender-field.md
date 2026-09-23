# S15P21A503-875 — NFT 카드 업로드에 성별 선택 필드 추가

| | |
|---|---|
| 티켓 | [S15P21A503-875](https://ssafy.atlassian.net/browse/S15P21A503-875) |
| 제목 | [FE] NFT 카드 업로드에 성별 선택 필드 추가 |
| 브랜치 | `feature/S15P21A503-875-nft-upload-gender-field` (`origin/develop` `4136e968` 기준) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 관련 | [S15P21A503-873](https://ssafy.atlassian.net/browse/S15P21A503-873) [BE] NFT 이미지 생성 요청에 gender 필드 연동 (`relates to`, 해야 할 일) |
| 포인트 | 2 |

**완료 기준 (티켓 원문)** — 선택 전에는 제출할 수 없고, 선택한 값이 요청에 포함되며 기존
사진·구단·동의 입력 흐름은 유지된다.

---

## 1. 왜 이 작업이 필요한가

카드 이미지를 만드는 것은 우리 서버가 아니라 **GPU 서버**다. BE 가
`POST /nft/generate` 로 사진과 `team_key` 를 실어 보내면 GPU 가 아바타를 만들어 돌려준다
(`docs/ai_api_contract.md` §7-2).

그 계약에 **`gender`(`male`·`female`)가 필수로 추가됐다.** 짝 티켓 `-873` 의 표현으로는
*"기존 요청은 400으로 실패한다"* — 즉 BE 가 `gender` 없이 GPU 를 부르면 생성 자체가 안 된다.
BE 는 그 값을 스스로 지어낼 수 없다. **`users` 에 성별 칼럼이 없기 때문이다.** 응원 구단은
`users.supportedTeam` 이라는 정본이 있어 BE 가 조회해서 채웠지만, 성별은 그런 자리가 없다.

그래서 **값은 업로드 요청에 실려 와야 하고, 그것을 받는 유일한 화면이 이 화면이다.**

이 티켓을 안 하면 `-873` 이 끝나도 생성이 400 으로 죽는다. 두 티켓은 같이 나가야 한다.

> 성별을 `users` 에 저장하지 않고 **업로드할 때마다 고르게** 하는 것은 `-873` 이 이미 잡은
> 방향이다 (*"NFT 업로드 입력의 성별 값을 검증해 GPU 요청에 전달"*). 이 티켓은 그 입력을
> 만든다. 회원 정보에 성별을 추가하는 일은 여기 범위가 아니다.

## 2. 현재 상태

### 지금 있는 것

업로드 화면(`fe/src/features/nft-cards/components/NftUploadPage.tsx`)의 `UploadForm` 이
제출 전에 네 가지를 본다.

| 입력 | 어디서 오는가 | 못 채웠을 때 |
|---|---|---|
| 사진 | 사용자가 고른다 | 제출 버튼이 잠긴다 |
| 응원 구단 | **서버**(`users.supportedTeam`) — 화면은 읽기만 | 안내 카드 + 폼 전체 잠금 |
| 영속성 동의 | 체크박스 | 제출 버튼이 잠긴다 |
| 외부 전송 동의 | 체크박스 | 제출 버튼이 잠긴다 |

전송 경로는 이렇다. 화면은 `fetch` 를 모른다 (코드 규칙 1).

```
UploadForm
  └─ nftMintsAdapter.uploadPhoto(userId, file)      adapters/nftMintsAdapter.ts (싱글턴)
       └─ HttpNftMintsAdapter.uploadPhoto            adapters/httpNftMintsAdapter.ts
            └─ uploadPhoto(userId, file)             api/nftMintsApi.ts
                 └─ FormData { image: File }  →  POST /api/v1/users/{id}/nft-mints
```

멀티파트인 것은 BE 가 Express 본문 한도(100KB)를 전역으로 풀지 않기 위해서다.
`Content-Type` 은 `client.ts` 가 판단하므로 우리가 붙이지 않는다.

### 지금 없는 것

- **저장소 어디에도 `gender` 문자열이 없다.** FE·BE·AI·문서 전부 grep 으로 확인했다
  (2026-09-22). 이 티켓이 FE 쪽 첫 등장이다.
- `@app/shared` 에 성별 상수가 없다. 구단(`KBO_TEAMS`)·상태값과 달리 공용 정본이 아직 없다.
- `docs/ai_api_contract.md` §7-2 의 요청 예시에도 `gender` 가 없다. **그 문서는 `-873` 이
  갱신한다** (티켓 본문에 명시돼 있다). 이 티켓은 건드리지 않는다.

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/nft-cards/model/types.ts` — 허용값 정의

```ts
export const NFT_CARD_GENDERS = ['male', 'female'] as const
export type NftCardGender = (typeof NFT_CARD_GENDERS)[number]
```

**`@app/shared` 가 아니라 FE 에 두는 이유**는 아래 §6 열린 질문 1번에 적었다.

값이 소문자 영문인 것은 GPU 계약이 그렇게 정해서다 — 화면에 보이는 말(`남성`·`여성`)과
전송값을 섞지 않는다.

### 3-2. `api/nftMintsApi.ts` — `uploadPhoto` 에 필드 추가

```ts
export async function uploadPhoto(
  userId: string,
  file: File,
  gender: NftCardGender,
): Promise<NftMint> {
  const body = new FormData()
  body.append(PHOTO_FIELD_NAME, file)
  body.append(GENDER_FIELD_NAME, gender)
  …
}
```

`PHOTO_FIELD_NAME` 이 이미 상수라 `GENDER_FIELD_NAME = 'gender'` 도 같은 자리에 같은 방식으로
둔다. 이름을 두 곳에 적지 않기 위해서다.

### 3-3. 어댑터 셋 — 시그니처를 따라 넓힌다

| 파일 | 하는 일 |
|---|---|
| `adapters/nftMintsAdapterPort.ts` | `uploadPhoto(userId, file, gender)` 로 인터페이스 변경 |
| `adapters/httpNftMintsAdapter.ts` | 그대로 넘긴다 |
| `adapters/mockNftMintsAdapter.ts` | **받기만 하고 쓰지 않는다** (`_gender`) |

목업이 `gender` 를 검사하지 않는 것은 의도다. 타입이 이미 두 값으로 좁혀 놓아서 런타임 검사가
**일어날 수 없는 상황에 대한 예외 처리**가 된다 (CLAUDE.md 2-2). 허용 범위 밖 입력을 막는 것은
`-873` 이 말한 대로 **API 경계**의 일이다.

> `tsconfig.app.json` 이 `noUnusedParameters: true` 라 `_` 접두사가 필요하다.

### 3-4. `components/NftUploadPage.tsx` — 선택 UI

**자리: 사진 카드 바로 아래, 동의 묶음 위.**

지금 폼 순서는 *지난 결과 안내 → 구단 → 비용 → 사진 → 동의 → 제출* 이다. 성별은 사진과 같은
부류다 — **무엇이 만들어지는지를 정하는 입력**. 동의는 마지막 관문이라 그 뒤로 미루지 않는다.

```
┌ CARD ────────────────────────────┐
│ 성별 고르기                        │  ← <legend>, 사진 카드의 label 과 같은 차림
│ AI 가 카드 이미지를 만들 때 써요.    │  ← body-sm / n-400
│ ( ) 남성   ( ) 여성                │  ← name 공유 radio 2개
└──────────────────────────────────┘
```

- `fieldset` + `legend` 로 묶는다. 라디오 묶음의 이름을 보조기술에 전달하는 표준 수단이고,
  이 화면이 동의 묶음에서 이미 쓰는 방식이다.
- **`disabled={teamMissing}`** — 사진 입력·동의 묶음과 같은 규칙이다. 구단을 안 고른 상태에서는
  폼 전체가 잠긴다.
- 라디오를 숨기지 않는다. `EventOddsPanel` 이 같은 판단을 적어 뒀다 — 색만으로 선택을 알리면
  색을 구분하지 못하는 사용자에게 아무것도 전달되지 않는다.
- 초기값 `null`. **미리 `male` 을 골라 두지 않는다** — 고르지 않은 것과 고른 것이 구분돼야
  완료 기준("선택 전에는 제출할 수 없고")이 성립한다.

상태와 제출:

```ts
const [gender, setGender] = useState<NftCardGender | null>(null)

const canSubmit =
  file !== null && fileError === null && gender !== null &&
  agreedPermanence && agreedTransfer && !teamMissing

// handleSubmit 진입 시 한 번 더 (코드 규칙 8)
if (submitting || file === null || gender === null || !canSubmit) return
onUploaded(await nftMintsAdapter.uploadPhoto(userId, file, gender))
```

`canSubmit` 에 이미 `gender !== null` 이 있는데 `handleSubmit` 에서 또 보는 것은 **타입 때문**이다.
`file === null` 을 따로 보는 지금 코드와 같은 이유 — 그래야 `gender` 가 `NftCardGender` 로 좁혀진다.

### 3-5. 손대지 않는 것

`index.ts`(공개 API)는 그대로다. 성별은 이 feature 밖에서 쓸 일이 없다.

## 4. 검증

FE 전용 테스트 프레임워크는 없다. 저장소 루트에서 명령을 돌리고 화면은 목업으로 눈으로 본다.

| 단계 | 확인 방법 |
|---|---|
| 1. 타입이 맞는가 | `pnpm --filter fe typecheck` — 어댑터 셋과 화면이 새 시그니처를 따랐는지 |
| 2. 린트 | `pnpm --filter fe lint` |
| 3. 빌드 | `pnpm fe:build` |
| 4. **선택 전 제출 불가** | `VITE_NFT_MINTS_ADAPTER=mock` · `pnpm fe:dev` → `/card/new` 에서 사진·동의 둘을 다 채워도 제출 버튼이 잠겨 있는가 |
| 5. **고르면 열린다** | 성별을 고른 순간 버튼이 살아나는가 |
| 6. **요청에 실리는가** | DevTools Network 의 `POST .../nft-mints` payload 에 `gender=male` 이 있는가. **목업은 네트워크를 타지 않으므로 이 단계만 `http` 어댑터로 본다** (BE 미구현이라 400/404 가 나도 요청 본문은 확인된다) |
| 7. 기존 흐름 유지 | 구단 미선택(`SEED_TEAM_MISSING`)이면 성별 묶음도 함께 잠기는가 · 사진 크기/형식 오류 문구가 그대로인가 · 업로드 성공 후 `GENERATING` 패널로 넘어가는가 |
| 8. 반응형 | 375px 에서 라디오 두 개가 넘치지 않는가 |

## 5. 하지 않을 것

- **`users` 스키마에 성별 추가.** BE·DB 영역이고 `-873` 도 그 방향이 아니다.
- **`docs/ai_api_contract.md` 갱신.** `-873` 의 완료 기준에 들어 있다. 두 사람이 같은 문단을
  고치면 충돌한다.
- **`@app/shared` 수정.** §6-1 참고.
- **성별별 안내 문구·미리보기.** 요청에 없다.
- **`gender` 거절 코드의 화면 문구.** BE 에 아직 코드가 없다 (§7).
- 인접한 문구·레이아웃 손보기. 이 화면의 기존 문장은 건드리지 않는다.

## 6. 열린 질문

### 6-1. 허용값을 `@app/shared` 로 올릴까? (기본안: 아니오)

| | FE 에 둔다 (기본안) | `@app/shared` 에 둔다 |
|---|---|---|
| 장점 | 이 티켓 안에서 끝난다. BE 빌드에 영향이 없다 | FE·BE 가 한 정본을 본다 |
| 단점 | 값이 두 곳(FE·BE)에 적힌다 | `packages/shared` 는 BE 도 쓰는 공용 패키지다. `-873` 이 시작도 안 했는데 먼저 손대면 두 티켓이 같은 파일에서 만난다. `import` 전에 `pnpm build` 를 돌려야 타입이 잡히는 것도 비용이다 |

**기본안을 FE 로 잡은 근거**는 값의 성격이다. `male`·`female` 두 개는 GPU 계약이 정하는 고정값이고
철자가 갈릴 여지가 없다. `betting-events` 가 겪은 `CANCELED`/`CANCELLED` 사고는 **상태값이 다섯이고
철자가 애매했기** 때문이었다.

> `-873` 담당자가 `@app/shared` 에 올리기로 하면 FE 는 그 상수를 import 하도록 한 줄만 바꾼다.
> 그때 이 결정을 되돌리는 비용은 거의 없다.

### 6-2. 라벨을 `남성`/`여성` 으로 할까?

카드 이미지의 외형을 정하는 값이라 `남자`/`여자` 보다 중립적인 `남성`/`여성` 을 기본안으로 잡았다.
**다른 표현을 원하면 지금 말해 주세요** — 이 값은 사용자의 신원 정보가 아니라 생성 파라미터라는 것이
설명줄("AI 가 카드 이미지를 만들 때 써요")에 드러나야 오해가 없다.

## 7. 알고 넘어가는 위험

- **`gender` 를 빼먹거나 잘못 보냈을 때의 BE 거절 코드가 아직 없다.** `-873` 이 그 경계를 만든다.
  화면이 제출 전에 막으므로 정상 경로에서는 안 생기지만, 그 코드가 생기면
  `UPLOAD_FAILURE_COPY` 에 한 줄이 필요할 수 있다. **`-873` 이 끝난 뒤 확인할 항목.**
- **FormData 의 필드 이름이 `gender` 라는 것은 티켓 본문이 유일한 근거다.** BE 코드가 아직 없어
  대조할 수 없다. 이름이 다르면 연동 시점에 400 이 되고, 고치는 비용은 상수 한 줄이다.
