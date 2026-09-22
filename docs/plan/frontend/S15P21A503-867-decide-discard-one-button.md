# [FE] NFT 결정 화면의 '다시 만들기'·'버리기' 버튼을 하나로 합친다 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-867](https://ssafy.atlassian.net/browse/S15P21A503-867) |
| 브랜치 | `feature/S15P21A503-867-decide-discard-one-button` (`develop` `7e6b284c` 기준) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 관련 | [-767](https://ssafy.atlassian.net/browse/S15P21A503-767) 이 두 버튼을 만들었다 · [-852](https://ssafy.atlassian.net/browse/S15P21A503-852) 가 폐기 API 를 붙였다 |

**완료 기준** (티켓 원문)

- `DecidePanel`(`fe/src/features/nft-cards/components/NftDecidePage.tsx`)의 폐기 버튼이 하나다
- 누르면 폐기 후 `/card/new` 로 이동한다 (`replace` 유지 — 뒤로가기가 결정 화면으로 돌아오지 않는다)
- `handleDiscard` 의 `thenUpload` 인자와 `onDiscard` prop 시그니처가 함께 정리된다
- 발행 관문을 지난 뒤(`locked` · `MINTING`)에는 여전히 폐기 버튼이 보이지 않는다
- `pnpm --filter fe lint` · `pnpm --filter fe typecheck` 통과

---

## 1. 왜 이 작업이 필요한가

`/card/decide` 는 버튼 세 개로 묻는다 — `발행하기` · `다시 만들기` · `버리기`.
그런데 뒤의 둘은 **같은 API 를 부르고 같은 화면에서 끝난다.**

```text
다시 만들기  → DELETE …/:mintId → navigate('/card/new', replace)
버리기       → DELETE …/:mintId → reload() → status 가 EXPIRED 로 바뀜
                                           → 화면 가드가 '/card/new' 로 replace
```

가드가 `DECIDING`·`MINTING` 이 아닌 상태를 전부 `/card/new` 로 보내기 때문에(`:180` 부근),
`버리기` 도 결국 업로드 화면에 도착한다. 차이는 **상태 조회 한 번을 더 하고 한 프레임 늦게
도착한다**는 것뿐이다.

사용자에게는 이것이 "고르면 다른 일이 일어나는 두 선택지" 로 읽힌다. 선택은 둘인데 결과가
하나면, 무엇을 골라야 하는지 고민하게 만들고 **얻는 것이 없다.** 30분 결정 시간 안에
판단해야 하는 화면에서는 특히 그렇다.

## 2. 현재 상태

`fe/src/features/nft-cards/components/NftDecidePage.tsx` (608줄) 한 파일 안에 전부 있다.

| 자리 | 지금 |
|---|---|
| `:255` `handleDiscard(mintId, thenUpload)` | `thenUpload` 로 뒤처리 분기 — `true` 면 `navigate`, `false` 면 `reload()` |
| `:303` 호출부 | `onDiscard={(thenUpload) => handleDiscard(mint.mintId, thenUpload)}` |
| `:401` prop 타입 | `onDiscard: (thenUpload: boolean) => void` |
| `:530` 버튼 | `다시 만들기` — `onDiscard(true)` |
| `:538` 버튼 | `버리기` — `onDiscard(false)` |
| `:77` 머리말 표 | *"`DECIDING` \| 결과 + 카운트다운 + 민팅·폐기·다시 만들기"* |

바깥 구조는 그대로 둔다 — `locked ? null : (...)` 이 버튼 묶음 전체를 감싸고 있어
**발행 관문을 지나면 세 버튼이 함께 사라진다.** 그 판정은 건드리지 않는다.

## 3. 무엇을 할 것인가

**파일 하나만 건드린다.** 버튼 하나를 지우고, 남은 하나가 `navigate` 경로를 쓴다.

### 3-1. 버튼 하나로

```tsx
// 지금 — 버튼 둘
<button … onClick={() => onDiscard(true)}>다시 만들기</button>
<button … onClick={() => onDiscard(false)}>버리기</button>

// 바꿀 것 — 하나
<button … onClick={onDiscard}>버리고 다시 만들기</button>
```

**문구는 `버리고 다시 만들기`** (2026-09-22 사용자 결정). 한쪽만 남기면 절반이 빠진다 —
`버리기` 는 도착지(업로드 화면)를 말하지 않고, `다시 만들기` 는 **지금 결과가 사라진다는
사실**을 숨긴다. 되돌릴 수 없는 일이라 그 쪽이 문구에 남아 있어야 한다.

375px 에서 버튼 묶음이 `flex-wrap` 이라 `발행하기` 아래로 한 줄 내려간다 — 검증에서 눈으로 본다.

### 3-2. 분기 인자 제거

- `handleDiscard(mintId: string)` — `thenUpload` 를 지우고 `navigate(ROUTE_PATHS.cardNew, { replace: true })` 만 남긴다
- `onDiscard: () => void` — prop 시그니처에서 인자를 지운다
- `reload` 는 **여전히 쓰인다** (오류 화면의 `다시 시도`). import 를 지우지 않는다

### 3-3. 주석

`:77` 머리말 표의 *"민팅·폐기·다시 만들기"* → 선택지 둘을 말하도록 고친다. 화면에 없는
선택지를 문서가 말하고 있으면 다음 사람이 찾다가 못 찾는다.

6번의 낡은 주석 두 줄도 이 커밋에서 함께 고친다 (파일 둘이 늘어난다).

## 4. 검증

목업 어댑터로 돈다 (`fe/.env` 의 `VITE_NFT_MINTS_ADAPTER=mock`). 목업 `discard` 는 실제
BE 와 같은 규약이다 — `DECIDING` 만 받고 `EXPIRED` 로 바꾼다.

| 단계 | 확인 방법 |
|---|---|
| 1. `pnpm fe:dev` → `/card/new` 에서 사진 올려 생성 대기 → `/card/decide` 도착 | 버튼이 **두 개**(`발행하기` · `버리고 다시 만들기`)로 보인다 |
| 2. `버리고 다시 만들기` 클릭 | `/card/new` 로 이동하고, 주소창에 히스토리가 쌓이지 않는다(뒤로가기가 결정 화면으로 안 돌아온다) |
| 3. 이동 후 `/card/decide` 로 직접 들어가기 | 가드가 다시 `/card/new` 로 보낸다 (지워진 결과가 남아 있지 않다) |
| 4. 카운트다운 만료 뒤 | 버튼이 `disabled` 인 기존 동작이 그대로다 |
| 5. 375px 로 좁히기 | 버튼이 줄바꿈되고 글자가 잘리지 않는다 |
| 6. `pnpm --filter fe lint` · `pnpm --filter fe typecheck` | MR 직전 각각 한 번. 통과 |

⚠️ **`locked` 구간은 손으로 못 본다.** 그 상태에 들어가려면 MetaMask 서명까지 진행해야
하는데(등록 지갑 + Amoy 네트워크), 이 변경은 `locked ? null : (...)` 판정을 건드리지 않으므로
**코드로 확인하고 결과 문서에 "실측 못 함" 으로 적는다.**

## 5. 하지 않을 것

- **확인 단계(모달·2단 클릭) 추가.** 지금도 없다. 폐기는 돈이 나가기 전이라 잃는 것이
  생성된 이미지뿐이고, 티켓 범위가 아니다
- **`발행하기` 버튼·카운트다운·지갑 안내 카드 손대기**
- **폐기 API·목업 어댑터 수정.** 계약은 그대로다
- **`fe/docs/api/nft-mints-discard.md` 정리.** 문서 전체가 "BE 에 아직 없다" 전제로 쓰여 있어
  두 줄로 끝나지 않는다. 아래 6번으로 보고만 한다

## 6. 함께 고치는 낡은 주석

`-852` 가 어제(2026-09-22) 폐기 API 를 붙였는데, FE 주석 두 곳이 아직 **없다고 말한다.**

| 파일 | 지금 문구 | 사실 |
|---|---|---|
| `adapters/nftMintsAdapterPort.ts:40` | *"BE 에 아직 엔드포인트가 없다"* | `DELETE :mintId` 가 있다 (`be/src/modules/nft/nft-mints.controller.ts:258`) |
| `api/nftMintsApi.ts:296` | *"배포 환경에서는 404 가 돌아온다"* | 404 가 아니다 |

경로·메서드는 양쪽이 일치한다 — **동작은 멀쩡하고 주석만 낡았다.** 내가 고치는 버튼이
부르는 바로 그 API 라, **이 커밋에서 함께 고친다** (7번 결정).

## 7. 결정된 것 (2026-09-22 사용자 확인)

1. **버튼 문구는 `버리고 다시 만들기`.** 근거는 3-1 에 적었다
2. **6번의 낡은 주석 두 줄을 이 커밋에 포함한다.** 별도 티켓으로 빼지 않는다 — 두 줄이고,
   이 버튼의 동작 근거를 읽는 사람이 바로 만나는 문구다. 5번의 "하지 않을 것" 에서
   `fe/docs/api/nft-mints-discard.md` 정리는 **여전히 제외**한다 (문서 본문 전체가 "초안" 전제로
   쓰여 있어 두 줄로 끝나지 않는다)
