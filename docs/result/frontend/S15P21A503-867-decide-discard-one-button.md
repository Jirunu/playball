# [FE] NFT 결정 화면의 '다시 만들기'·'버리기' 버튼을 하나로 합친다 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-867](https://ssafy.atlassian.net/browse/S15P21A503-867) |
| 브랜치 | `feature/S15P21A503-867-decide-discard-one-button` (`develop` `7e6b284c` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-867-decide-discard-one-button.md`](../../plan/frontend/S15P21A503-867-decide-discard-one-button.md) |
| 담당 | 임지영 (FE) |

**한 줄 결과** — `/card/decide` 의 폐기 버튼 두 개(`다시 만들기` · `버리기`)를
**`버리고 다시 만들기` 하나**로 합쳤다. 화면 파일 하나와, 같은 API 를 설명하던 낡은 주석 두
곳을 고쳤다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **결정 화면** | `/card/decide`. AI 가 만든 카드 이미지를 보고 **발행할지 버릴지 고르는** 자리 |
| **폐기(discard)** | 만들어진 결과를 지금 버리는 것. `DELETE /users/{userId}/nft-mints/{mintId}` |
| **`DECIDING`** | 결과가 나왔고 아직 결정하지 않은 상태. 30분 지나면 서버가 `EXPIRED` 로 만든다 |
| **관문** | `POST …/mint`. **이것을 지나면 마일리지 1,000 M 이 이미 빠졌고 되돌릴 수 없다** |
| **가드** | 화면 맨 위의 상태 판정. `DECIDING`·`MINTING` 이 아니면 `/card/new` 로 되돌린다 |

돈이 빠지는 시점이 중요하다 — **폐기는 관문 앞에서만 할 수 있고, 그래서 잃는 것은 만들어진
이미지뿐이다.** 마일리지는 아직 안 빠졌다.

## 1. 구조 — 무엇이 어떻게 바뀌었나

바뀐 파일은 셋이고, 그중 **화면 로직은 하나**다.

```text
fe/src/features/nft-cards/
├─ components/NftDecidePage.tsx      ← 버튼 둘 → 하나. 분기 인자 제거
├─ adapters/nftMintsAdapterPort.ts   ← 주석만 (낡은 "BE 에 없다")
└─ api/nftMintsApi.ts                ← 주석만 (같은 이유)
```

### 전에는 — 선택 둘, 결과 하나

```text
[다시 만들기] → DELETE …/:mintId → navigate('/card/new', replace)
[버리기]      → DELETE …/:mintId → reload() → status 가 EXPIRED 로 바뀜
                                            → 가드가 '/card/new' 로 replace
```

두 버튼이 **같은 API 를 부르고 같은 화면에서 끝났다.** `버리기` 쪽은 상태 조회를 한 번 더 하고
한 프레임 늦게 도착하는 것이 차이의 전부였다. 사용자에게는 "고르면 다른 일이 일어나는 두
선택지" 로 읽히는데, 실제로는 고를 것이 없었다.

### 지금은

```text
[버리고 다시 만들기] → DELETE …/:mintId → navigate('/card/new', replace)
```

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `components/NftDecidePage.tsx`

**① 버튼 하나로, 문구는 `버리고 다시 만들기`**

한쪽 이름만 남기면 절반이 빠진다. `버리기` 는 **도착지**(업로드 화면)를 말하지 않고,
`다시 만들기` 는 **지금 결과가 사라진다는 사실**을 숨긴다. 되돌릴 수 없는 쪽이 이름에 남아
있어야 해서 둘을 다 말하는 문구로 갔다 (2026-09-22 사용자 결정).

```tsx
<button className={OUTLINE_BUTTON} disabled={busy || mintId === null} onClick={onDiscard}>
  버리고 다시 만들기
</button>
```

`disabled` 조건은 **건드리지 않았다** — 전에도 `busy || mintId === null` 이었다.

**② `thenUpload` 분기 제거**

```tsx
// 전
async function handleDiscard(mintId: string, thenUpload: boolean) { …
  if (thenUpload) void navigate(ROUTE_PATHS.cardNew, { replace: true })
  else reload()

// 후
async function handleDiscard(mintId: string) { …
  void navigate(ROUTE_PATHS.cardNew, { replace: true })
```

`onDiscard` prop 도 `(thenUpload: boolean) => void` → `() => void` 가 됐다. 인자가 하는 일이
없어졌으므로 타입에서도 지웠다 — 남겨 두면 "뭔가 고를 수 있다" 는 잘못된 신호가 된다.

`replace: true` 를 유지한 것이 중요하다. 방금 버린 결정 화면이 히스토리에 남으면 뒤로가기로
돌아갔다가 가드에 다시 튕긴다.

⚠️ **`reload` 는 지웠으면 안 된다.** 오류 화면의 `다시 시도` 버튼이 여전히 쓴다
(`:145`). 이 폐기 경로에서만 안 쓰게 된 것이다.

**③ 머리말 표 한 줄**

`| DECIDING | 결과 + 카운트다운 + 민팅·폐기·다시 만들기 |` → `민팅·버리고 다시 만들기`.
화면에 없는 선택지를 문서가 말하면 다음 사람이 찾다가 못 찾는다.

### 2-2. 주석 두 곳 — 사실이 아니게 된 문구

계획서 6번으로 보고한 것을 이 커밋에서 함께 고쳤다 (사용자 결정).

| 파일 | 전 | 후 |
|---|---|---|
| `adapters/nftMintsAdapterPort.ts:40` | *"BE 에 아직 엔드포인트가 없다"* | `DELETE /users/{userId}/nft-mints/{mintId}` 와 짝이고 `DECIDING` 만 받는다 |
| `api/nftMintsApi.ts:296` | *"배포 환경에서는 404 가 돌아온다"* | `-852` 가 붙였다. `DECIDING` 이 아니면 409 |

[`-852`](https://ssafy.atlassian.net/browse/S15P21A503-852) 가 2026-09-22 에 폐기 API 를
`develop` 에 넣었다. **경로·메서드는 FE 가 이미 맞게 부르고 있었다** — 동작은 멀쩡하고 주석만
낡은 상태였다. 내가 고치는 버튼이 부르는 바로 그 API 라 함께 고쳤다.

## 3. 검증 결과

목업 어댑터로 실제 흐름을 돌렸다 (`VITE_NFT_MINTS_ADAPTER=mock`). 목업 `discard` 는 BE 와 같은
규약이다 — `DECIDING` 만 받고 `EXPIRED` 로 바꾼다.

이 워크트리 전용 dev 서버(`pnpm --filter fe exec vite --port 5175`)로 띄웠다. **5173 은 다른
워크트리가 쓰고 있었다.**

| 단계 | 결과 |
|---|---|
| 1. 로그인(`yebin`) → `/card/new` 에서 사진 올리고 8초 대기 → `/card/decide` | ✅ 버튼이 둘 — `1,000 M 내고 발행하기` · `버리고 다시 만들기`. `버리기` 없음 |
| 2. `버리고 다시 만들기` 클릭 | ✅ `/card/new` 로 이동. `history.length` 5 → 5 (`replace` 확인) |
| 3. 이동 후 `/card/decide` 로 직접 들어가기 | ✅ 가드가 `/card/new` 로 되돌린다. "…남아 있지 않아요. 다시 만들어 보실 수 있어요." |
| 4. 375px 폭 | ✅ 두 버튼이 세로로 쌓인다 (`y` 1181 / 1241). 글자 잘림 없음(`scrollWidth ≤ clientWidth`), 가로 스크롤 없음 |
| 5. `pnpm --filter @app/shared build` → `pnpm --filter fe lint` | ✅ oxlint 무경고 |
| 6. `pnpm --filter fe typecheck` | ✅ `tsc -b` 통과 |

375px 은 스크린샷 대신 **DOM 좌표를 재서** 확인했다 — 미리보기 창이 렌더를 끝내지 못해
스크린샷이 잘려 나왔다. 좌표·`scrollWidth` 값이 잘림 여부에는 더 직접적인 근거다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 실측하지 못한 두 자리 (완료 기준 일부)

| 못 본 것 | 왜 | 대신 한 것 |
|---|---|---|
| **`locked`·`MINTING` 구간에서 버튼이 사라지는지** | 그 상태에 들어가려면 등록 지갑 + Amoy 네트워크로 **MetaMask 서명까지** 해야 한다. 이 브라우저에는 MetaMask 가 없다 | 버튼 묶음을 감싼 `locked ? null : (…)` 판정을 **건드리지 않았다.** diff 로 확인 가능 |
| **카운트다운 만료 뒤 동작** | 30분을 기다려야 한다 | `expired` 는 발행 버튼에만 걸려 있고 폐기 버튼의 `disabled` 는 전과 같다 (`busy \|\| mintId === null`) |

### 4-2. 로컬 `.env` 에 키 하나가 없어서 화면이 통째로 안 떴다

작업 시작 때 `develop` 을 36커밋 당겨왔는데, 그중
[`-857`](https://ssafy.atlassian.net/browse/S15P21A503-857) 이 새 환경변수를 요구했다.
`fe/.env` 는 gitignore 라 자동으로 따라오지 않아 **흰 화면 + 콘솔 에러** 가 됐다.

```dotenv
VITE_RAFFLE_ENTRIES_ADAPTER=mock
```

내 `fe/.env` 에 이 줄을 넣어 해결했다. **저장소에는 커밋되지 않는다** — `.env.example` 에는
이미 있다. `develop` 을 당긴 다른 사람도 같은 증상을 겪으므로 팀에 공유가 필요하다.

### 4-3. `fe/docs/api/nft-mints-discard.md` 는 여전히 낡았다

문서 본문 전체가 *"BE 에 아직 없다"* 전제로 쓰여 있다. 주석 두 줄과 달리 **문장 몇 개를
고치는 일이 아니라 문서의 전제를 바꾸는 일**이라 이 티켓에서 빼고, 코드 주석에
*"그 문서의 전제는 낡았다"* 를 명시해 두었다. 별도 `docs/` 티켓 거리다.
