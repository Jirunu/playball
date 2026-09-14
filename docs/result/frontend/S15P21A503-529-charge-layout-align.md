# S15P21A503-529 — 충전 페이지 레이아웃을 인출 화면에 맞추기 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-529](https://ssafy.atlassian.net/browse/S15P21A503-529) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 브랜치 | `feature/S15P21A503-529-charge-layout-align` |
| 계획서 | [`docs/plan/frontend/S15P21A503-529-charge-layout-align.md`](../../plan/frontend/S15P21A503-529-charge-layout-align.md) |
| 결과 | **충전 확인 화면**을 인출 확인과 같은 카드 구조로 바꿨다. 충전 로직은 한 줄도 손대지 않았고, 중복 구현이던 지갑 안내 ~100줄이 사라졌다. 설명 문구는 사용자 지정으로 **두 화면 모두** 바꿨다 (§3-5) |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

이 서비스에는 **같은 성격의 돈 흐름이 두 개** 있다.

| | 방향 | 화면 세 장 |
|---|---|---|
| **충전** | 코인 → 포인트 | 금액 입력 → **확인** → 결과 |
| **인출** | 포인트 → 코인 | 금액 입력 → **확인** → 결과 |

두 흐름 모두 가운데 **확인** 화면에서 "정말 이 금액으로 진행할 것인가" 를 묻는다. 이 티켓이 손댄 곳이 거기다.

* **등록 지갑 (`boundAddress`)** — 가입할 때 계정에 1:1 로 붙은 MetaMask 주소. 바꿀 수 없다
* **연결 지갑** — 지금 이 브라우저의 MetaMask 에 물려 있는 주소. 등록 지갑과 **다를 수 있다**
* **`useWalletBinding`** — 두 주소를 대조해 네 상태 중 하나를 내놓는 훅
  `MATCHED` (같다) · `MISMATCHED` (다른 지갑) · `DISCONNECTED` (연결 안 됨) · `NOT_INSTALLED` (MetaMask 없음)
* **`ConnectedWalletCard`** — 그 네 상태를 카드 한 장으로 그리는 **공용 컴포넌트**. 내 정보·충전 금액·인출 두 화면·베팅이 함께 쓴다

---

## 1. 구조 — 무엇이 어디로 갔나

### 1-1. 손댄 파일

```
fe/src/features/point-charge/components/
└─ ChargeConfirmPage.tsx     ← 구조 변경은 이 파일만 (368줄 → 329줄)

fe/src/features/point-withdrawal/components/
└─ WithdrawConfirmPage.tsx   ← 설명 문구 3줄만 (§3-5, 사용자 지정)
```

**구조를 바꾼 것은 `ChargeConfirmPage` 하나다.** 계획서 §2에 적은 대로, 티켓이 함께 지목한 `ChargePage.tsx` 와 `ChargeResultPage.tsx` 는 이미 인출과 같은 카드 구조였다 (`-394` 에서 정리됨).

인출 확인 파일은 **제목 아래 설명 문단만** 건드렸다 — 카드·버튼·실패 분류·폴링은 그대로다.

### 1-2. 화면이 바뀐 모양

```
  before (줄글)                            after (인출 확인과 같은 구조)
┌────────────────────────────┐          ┌──────────────────────────────────┐
│ h1 충전 확인               │          │ h1 충전 확인                     │
│                            │          │ 아래 금액만큼 연결된 지갑에서 …  │
│ "MetaMask 지갑 0xAbC…123   │          │ ※ 1코인 = 1P                     │
│  에서 10,000 코인을        │          │                                  │
│  PlayBall 포인트 10,000 P  │          │ ┌─── CARD (2칸) ──┐ ┌─────────┐ │
│  로 전환합니다."           │          │ │ dl              │ │Connected│ │
│ ※ 목업 단계입니다          │          │ │  충전 금액      │ │Wallet   │ │
│                            │          │ │   10,000 P      │ │Card     │ │
│ ┌ 지갑 상태 블록 ────────┐ │          │ │  ───────────    │ │ (1칸)   │ │
│ │ renderWalletBlock      │ │   ──▶    │ │  차감 코인      │ │         │ │
│ │ (네 상태 자체 구현)    │ │          │ │   10,000 코인   │ │ 주소    │ │
│ │ + 연결/전환 버튼       │ │          │ │                 │ │ 각주    │ │
│ └────────────────────────┘ │          │ │ [지갑 안내]     │ │ [지갑   │ │
│ ┌ 오류 블록 ─────────────┐ │          │ │ [실패 안내]     │ │  열기]  │ │
│ └────────────────────────┘ │          │ │                 │ │         │ │
│                            │          │ │ (주)(이전으로   │ │         │ │
│ (충전하기) (이전으로)      │          │ │      돌아가기)  │ │         │ │
│                            │          │ │ ─────────────── │ │         │ │
│ ┌ dashed ────────────────┐ │          │ │ 개발 전용       │ │         │ │
│ │ 개발 전용              │ │          │ └─────────────────┘ └─────────┘ │
│ └────────────────────────┘ │          │                                  │
└────────────────────────────┘          └──────────────────────────────────┘
  max-w-read (720)                        max-w-content (1200)
```

### 1-3. 인출 확인과 나란히 놓고 본 결과

실제 dev 서버에서 두 화면을 열어 DOM 을 대조했다.

| | 인출 확인 | 충전 확인 (after) |
|---|---|---|
| `section` | `max-w-content space-y-6` | **같음** |
| 그리드 (1280px) | `373.3px 373.3px 373.3px` | **같음** |
| 카드 | `rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised md:col-span-2` | **같음** |
| `dl` | 인출 금액 │ 남는 인출 가능액 │ 받는 코인 | 충전 금액 │ 차감 코인 |
| 카드 안 버튼 | `… 인출하기` · `이전으로 돌아가기` · (개발) | `… 충전하기` · `이전으로 돌아가기` · (개발) |
| 옆 카드 | `연결된 MetaMask 지갑` | **같음** |
| 375px | 1열 343px | **같음** |

`dl` 한 줄이 적은 것은 의도다 — §3-2.

---

## 2. 사라진 것 — `renderWalletBlock`

가장 큰 덩어리다. 이 파일이 **`ConnectedWalletCard` 와 같은 일을 두 번 하고 있었다.**

```
before                                  after
────────────────────────────────        ────────────────────────────────
ChargeConfirmPage.tsx                   ChargeConfirmPage.tsx
 └ renderWalletBlock()  ~100줄           └ (없음)
    ├ MISMATCHED  안내 + 전환 버튼
    ├ DISCONNECTED 안내 + 연결 버튼      ConnectedWalletCard  ← 옆 칸에 세운다
    └ NOT_INSTALLED 안내                  └ WalletBindingStatus
                                             ├ MATCHED / MISMATCHED
   ConnectedWalletCard 는 없었다             ├ DISCONNECTED / NOT_INSTALLED
                                             └ 연결·전환 버튼 (카드 바닥 고정)
```

둘 다 같은 `useWalletBinding` 을 부르고 같은 네 상태를 그렸다. **같은 상태를 두 곳이 다르게 말할 수 있는 구조**였고, 실제로 한쪽만 고쳐지는 사고가 나기 쉬운 자리였다. 인출 확인은 처음부터 공용 카드 하나만 쓴다.

함께 지워진 것: `toChecksumAddress` import, `type WalletBindingState` import, `connect`/`switchAccount`/`isConnecting` 구조분해.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. 제목 아래 줄글 → 한 줄 설명

**before** — 금액과 지갑 주소를 문장으로 풀었다.

> `MetaMask 지갑 0xAbC…123 에서 10,000 코인을 PlayBall 포인트 10,000 P 로 전환합니다. 지갑 주소와 금액을 확인해 주세요.`

**after** — 인출과 같은 한 줄로 줄이고, 값은 카드가 맡는다. (이 문장은 뒤에 §3-5에서 한 번 더 바뀐다.)

> `아래 금액만큼 연결된 지갑에서 PlayBall 포인트를 충전할게요.`

**🔴 트레이드오프가 하나 있다** (계획서 §7-1에서 확인받음). 일치 상태에서 연결 주소가 `지갑 주소 보기` 로 **접힌다** — 확인이 한 번의 클릭 뒤로 물러난다. 그래도 이쪽을 골랐다:

* 인출 확인도 같은 모양이다. 안 맞추면 두 화면이 또 갈린다
* **불일치일 때는 반대로 강해진다.** 카드 면이 빨개지고 등록 주소와 연결 주소가 **펼쳐진 채로** 나란히 나온다. 정작 위험한 상태에서 확인이 세진다

### 3-2. 금액 요약 `dl` — 두 줄

```tsx
<dl>
  <div className="border-b border-n-100 py-3">
    <dt>충전 금액</dt>
    <dd><span className="text-metric-md tabular-nums">{formatAmount(amount)}</span> P</dd>
  </div>
  <div className="py-3">
    <dt>차감 코인</dt>
    <dd className="mt-1 tabular-nums">{formatAmount(amount)} 코인 (모킹)</dd>
  </div>
</dl>
```

인출의 세 줄을 **방향만 뒤집어** 옮겼다 (`받는 코인` ↔ `차감 코인`).

**가운데 줄(`남는 인출 가능액`)은 넣지 않았다.** 그 값은 인출 확인이 `getMyBalance` 를 읽어서 만든다. 충전 확인은 **조회를 하나도 하지 않는 화면**이라, 줄 하나를 위해 API 호출 · 로딩 상태 · 오류 상태가 통째로 들어온다. 티켓의 *"충전 로직·API 호출 변경 없음"* 과 정면으로 부딪힌다. 잔액은 바로 다음 결과 화면이 보여준다.

### 3-3. 버튼 — 문구만 바꾸고 잠금 규칙은 그대로

```tsx
<div className="mt-4 flex flex-wrap items-center gap-3">
  <button className={ACCENT_BUTTON} disabled={isSubmitting || !canSubmit}>…</button>
  <button className={SECONDARY_BUTTON} disabled={isSubmitting}>이전으로 돌아가기</button>
</div>
```

* 카드 **안**으로 들어왔다 (인출과 같은 자리)
* `이전으로` → **`이전으로 돌아가기`**
* **잠금 규칙은 원래부터 같았다.** 보조 버튼의 `disabled={isSubmitting}` 은 이미 있던 코드다 — 확인만 하고 그대로 뒀다

**⚠️ 보조 버튼의 색은 바꾸지 않았다.** 인출 쪽은 `border-navy`, 충전 쪽은 `border-n-400` 인데, [`design-system.md`](../../../fe/docs/conventions/design-system.md) §6이 secondary 를 **`배경 n-0 · 글자 navy · 테두리 n-400`** 으로 정해 뒀다. **충전 쪽이 정본이고 인출 쪽이 벗어나 있다.** 충전을 인출에 맞추면 규격에서 멀어지므로 맞추지 않았다 — §5에 남긴다.

### 3-4. 실패 안내 — 자리만 옮기고 색 배정은 손대지 않음

세 갈래(`DUPLICATE` / `UNCERTAIN` / `RETRYABLE`)를 카드 안 `p-3` 블록으로 옮겼다 (인출과 같은 크기). 문구와 색은 그대로다.

**`UNCERTAIN` 이 `pending`(노랑) 인 것은 실수가 아니다.** 백엔드는 nonce 충돌·체인 연결 불가에서 원장 줄을 `PAID` 로 남긴다 — 민팅이 나갔는지 알 수 없기 때문이다. 여기를 빨간 "실패" 로 바꾸면 사용자가 새 요청을 만들고, 첫 민팅이 성사됐다면 **두 번 지급된다.** 그래서 색을 맞추자는 유혹을 피했고, 코드에 그 이유를 주석으로 남겼다.

### 3-5. 설명 문구 — 두 화면 모두 (사용자 지정)

작업 후반에 사용자가 두 확인 화면의 설명 문구를 직접 지정했다. **인출 확인 파일도 이 한 군데만 함께 바꿨다** — 완료 기준의 *"문구 톤이 같다"* 에 해당하고, 한쪽을 다른 쪽에 맞추는 것이 아니라 **양쪽을 같은 모양으로** 만드는 변경이라 *"인출을 충전 쪽으로 맞추지 않는다"* 와 부딪히지 않는다.

| | before | after |
|---|---|---|
| 충전 | `아래 금액만큼 코인을 PlayBall 포인트로 전환합니다. 1코인 = 1P` | `아래 금액만큼 연결된 지갑에서 PlayBall 포인트를 충전할게요.` |
| 인출 | `아래 금액만큼 포인트를 소각합니다. 1P = 1코인` | `아래 금액만큼 PlayBall 포인트를 연결된 지갑에 넣어드릴게요.` |

바뀐 점 셋:

1. **주어가 사용자 쪽으로 왔다.** `전환합니다`·`소각합니다` 는 시스템이 하는 일을 서술하고, `충전할게요`·`넣어드릴게요` 는 사용자에게 말한다. 두 화면이 같은 어투가 됐다
2. **`소각` 이 본문에서 빠졌다.** 사용자가 확인할 것은 "코인이 지갑에 들어온다" 이고, 소각은 그걸 이루는 내부 절차다
3. **환율이 본문에서 각주로 내려갔다** — `※ 1코인 = 1P` / `※ 1P = 1코인`
4. **기존 각주를 지웠다** (아래)

#### 🔴 목업 고지가 확인 화면에서 빠졌다 — 앞 화면에만 남는다

두 화면의 각주는 각각 한 줄씩이고, 원래 있던 고지는 **사용자 지시로 지웠다.**

| | 지운 줄 |
|---|---|
| 충전 확인 | `※ 목업 단계입니다. 실제 코인은 차감되지 않습니다.` |
| 인출 확인 | `※ 소각은 실제로 일어나고, 코인 지급은 모킹 처리됩니다.` |

그 줄은 **지금 단계에서 지갑 팝업이 뜨지 않고 입금도 오지 않는다**는 사실을 알리는 자리였다 (충전은 백엔드가 등록 지갑으로 mint 하고, 인출은 소각만 실제로 일어나며 코인 지급은 없다). 지우면서 확인 화면에서는 그 말을 하지 않는다.

**흐름 전체에서 사라지지는 않았다.** 바로 앞 금액 입력 화면이 같은 성격의 고지를 그대로 갖고 있다:

| 화면 | 남아 있는 줄 |
|---|---|
| [`ChargePage.tsx:106`](../../../fe/src/features/point-charge/components/ChargePage.tsx) | `※ 가상 결제입니다. 실제로 청구되지 않습니다.` |
| [`WithdrawPage.tsx:99`](../../../fe/src/features/point-withdrawal/components/WithdrawPage.tsx) | `※ 포인트는 실제로 소각되고, 코인 지급은 모킹 처리됩니다.` |

⚠️ **그래서 이제 그 두 줄이 유일한 자리다.** 앞 화면을 정리하는 티켓이 나중에 그 줄을 지우면 목업이라는 사실을 말하는 곳이 흐름에 하나도 남지 않는다. 두 확인 화면 파일에 이 사실을 주석으로 박아 뒀다.

**남는 노출**: 확인 화면을 북마크·새로고침으로 **직접 열면** 금액 화면을 거치지 않아 고지를 한 번도 못 본다. 충전 확인은 `?amount=` 가 유효하면 그대로 그려지므로 실제로 가능한 경로다.

### 3-6. 손대지 않은 것

`submit()` · `paymentId`(마운트당 1회) · `inFlight` 래치 · `toSubmitError` 분류 · `errorAllowsSubmit` · `navigate(chargeResult, {replace:true})` — **전부 그대로.**

`walletReady` 만 표현이 바뀌었다. 전에는 `walletReady` 와 `skipWalletCheck` 를 `canSubmit` 에서 각각 조합했는데, 인출처럼 한 값으로 합쳤다. **판정 결과는 같다** — 카드 안 지갑 안내를 이 값 하나로 켜고 끄기 위해서다.

```tsx
// before
const walletReady = binding?.kind === 'MATCHED'
const canSubmit = errorAllowsSubmit && (walletReady || (import.meta.env.DEV && skipWalletCheck))

// after
const walletReady = binding?.kind === 'MATCHED' || (import.meta.env.DEV && skipWalletCheck)
const canSubmit = errorAllowsSubmit && walletReady
```

---

## 4. 검증 결과

### 4-1. 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe exec prettier --write <해당 파일>` | `(unchanged)` — 포맷 차이 없음 |
| `pnpm --filter fe typecheck` | ✅ 통과 |
| `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| `pnpm fe:build` | ✅ `394 modules transformed` · `built in 1.14s` |

> 빌드 경고 `chunks larger than 500 kB` 는 이 변경과 무관하게 원래 있던 것이다 (번들이 오히려 줄었다).

### 4-2. dev 서버 (`localhost:5175`, 목업 어댑터, 계정 `wallet`)

| 확인 | 결과 |
|---|---|
| 인출 확인과 DOM 대조 (1280px) | ✅ §1-3 표 |
| 375px | ✅ 1열 343px · 가로 스크롤 없음 (`scrollWidth 375 = innerWidth`) |
| **502 `CHAIN_SEND_FAILED`** (금액 50,000) | ✅ `pending` 블록 "처리 중일 수 있습니다" · **주 버튼 잠김** · 보조 버튼 살아 있음 |
| **409 중복** (금액 5,000, 재시도) | ✅ 1차 `failed` 블록 "서버에 연결할 수 없습니다" + 버튼 살아 있음 → 2차 `pending` "이미 처리된 요청입니다" + **주 버튼 잠김** |
| **성공** (금액 10,000) | ✅ 제출 중 `처리 중…` · **보조 버튼 잠김** · `/charge/result?id=…` 로 이동 |
| `이전으로 돌아가기` | ✅ `/charge` 로 이동 |
| 지갑 `NOT_INSTALLED` | ✅ 옆 카드가 안내 · 주 버튼 잠김 · 카드 안 "옆 카드에서 지갑을 연결해 주세요" 표시 |
| `지갑 검사 건너뛰기` (개발 전용) | ✅ 안내가 사라지고 버튼이 풀린다 |
| 콘솔 오류 | ✅ 없음 |
| **설명 문구** (§3-5) | ✅ 충전 `아래 금액만큼 연결된 지갑에서 PlayBall 포인트를 충전할게요.` + `※ 1코인 = 1P` / 인출 `아래 금액만큼 PlayBall 포인트를 연결된 지갑에 넣어드릴게요.` + `※ 1P = 1코인` — **각 화면 두 줄만 남고 기존 각주가 사라진 것**까지 확인 |

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 실행하지 못한 검증 — 지갑 `MATCHED` / `MISMATCHED` / `DISCONNECTED`

검증 브라우저에 **MetaMask 확장이 없어** `NOT_INSTALLED` 상태만 실제로 그려 봤다. 나머지 세 상태는 눈으로 확인하지 못했다.

**위험은 낮다.** 그 세 상태를 그리는 것은 이제 이 파일이 아니라 공용 `ConnectedWalletCard` 이고, 그 컴포넌트는 **이번 변경에서 한 글자도 건드리지 않았다.** 내 정보 · 충전 금액 화면 · 인출 두 화면이 이미 같은 카드를 쓰고 있다.

다만 **카드 안 지갑 안내 문구**(`충전은 등록한 지갑이 연결되어 있어야 합니다…`)는 `MATCHED` 가 아닐 때만 뜨므로, MetaMask 가 있는 환경에서 한 번 눌러 보면 좋다.

### 5-2. 보조 버튼 색이 두 흐름에서 다르다 — 인출 쪽이 규격 밖

| 화면 | secondary 테두리 | design-system §6 |
|---|---|---|
| 충전 확인 · 충전 결과 | `n-400` | ✅ 규격 |
| 인출 확인 · 인출 결과 | `navy` | ❌ 규격 밖 |

이 티켓은 **충전을 인출에 맞추는 방향**이라 여기서 고칠 수 없다 — 고치면 규격에서 멀어진다. 반대 방향(인출을 규격에 맞추기)은 티켓 범위 밖이다(*"인출 화면을 충전 쪽으로 맞추는 것 — 방향이 반대다"*).

**별도 chore 티켓을 권한다**: `[FE] 인출 화면 보조 버튼을 design-system secondary 규격으로` · SP 1. 파일 하나(`WithdrawConfirmPage.tsx`)의 상수 한 줄이다.

### 5-3. 🔴 목업 고지가 금액 화면 두 줄에만 남는다

§3-5. 확인 화면에서 뺐으므로 **`ChargePage.tsx:106` 과 `WithdrawPage.tsx:99` 가 유일한 자리**다.

* 그 두 줄을 지우는 변경이 나오면 목업이라는 사실이 흐름에서 통째로 사라진다 → 두 확인 화면에 주석으로 경고를 박아 뒀다
* 확인 화면을 URL 로 직접 열면 고지를 한 번도 못 본다

시연 전에 **금액 화면을 거치는 경로로 한 번 훑어 보기를 권한다.**

### 5-4. 범위 밖이라 그대로 둔 것

* **한도 사전 차단 · 오류 코드 노출** — `S15P21A503-362` 가 맡는다. 같은 화면이지만 다른 일이다
* **`ChargePage.tsx` 의 상수 이름** — `START_BUTTON` 이 인출의 `SUBMIT_BUTTON` 과 다르다. 클래스 값은 같아서 **동작·모양에 차이가 없다.** 최소 변경 원칙으로 두었다
* **`ChargeResultPage.tsx`** — 이미 카드 구조라 열지 않았다

### 5-5. 발견했지만 지우지 않은 것

없다. 이번 변경으로 쓰이지 않게 된 import(`toChecksumAddress`, `WalletBindingState`)는 전부 지웠다.
