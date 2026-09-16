# [S15P21A503-647] 이미 참여한 경기에서 베팅 입력과 제출을 모두 잠근다 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-647](https://ssafy.atlassian.net/browse/S15P21A503-647) |
| **브랜치** | `fix/S15P21A503-647-lock-placed-bet-form` (`develop` `4e52284` 기준) |
| **계획서** | [`S15P21A503-647-lock-placed-bet-form.md`](../../plan/frontend/S15P21A503-647-lock-placed-bet-form.md) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) |
| **레이블 · SP** | `FE` · 3 |

**한 줄 결과**: 진입할 때 내 기존 베팅을 한 번 조회해 **금액 입력칸과 제출 버튼을 함께**
잠그고 이유를 말한다. **조회가 실패하면 아무것도 잠그지 않는다** — 이 조회는 권한 판정이
아니라 편의다.

---

## §0. 무엇이 문제였나

### 0-1. 걸 수 없는 경기라는 사실을 제출해 봐야 알았다

한 경기에 한 번만 걸 수 있는데(`@@unique([eventId, walletAddress])`), 베팅 화면은 진입할 때
내 기존 베팅을 **조회하지 않았다.**

```
전:  진입 → 금액 입력 → 서명 → 접수 → 409 BET_ALREADY_PLACED → 버튼만 잠김
후:  진입 → (이미 참여했다면) 입력칸·버튼이 처음부터 잠김 + 안내 + 내 참가 내역 링크
```

### 0-2. 잠근 뒤에도 입력칸이 열려 있었다

버튼을 잠그는 것 자체는 의도였다(`useBetSubmission.ts` 의 `TERMINAL_CODES`). 문제는
**금액 입력칸이 남아 있었다는 것**이다. 눌러도 소용없는 상태에서 숫자를 계속 칠 수 있으면
사용자는 *값이 틀렸나* 하고 고치기를 반복한다.

### 0-3. 🔴 같은 버그가 화면 둘에 있었다

`PlaceBetPage`(전용 베팅 화면)와 `PublicEventDetail`의 인라인 베팅(S15P21A503-411)이
**같은 훅**을 쓴다. 인라인 쪽이 더 흔한 경로라 한쪽만 고치면 **자주 보이는 쪽에 버그가
남는다.** 둘 다 고쳤다.

---

## §1. 구조

```
fe/src/features/bets/
  lib/findMyBetStatus.ts              (신규) 진입 조회 한 조각 — 실패를 삼키고 null 을 준다
  hooks/useBetSubmission.ts           existingBetStatus 입력 · alreadyPlaced·canEditAmount 출력
  components/PlaceBetPage.tsx         진입 조회 합류 · input disabled · 안내 카드
fe/src/features/betting-events/
  components/PublicEventDetail.tsx    〃 (인라인 베팅)
```

**BE·AI·contracts 를 건드리지 않았다. 새 API 도 새 의존성도 없다.** 파일 넷, 순증 약 190줄
(절반이 주석).

### 1-1. 계획서와 달라진 점

| | 계획서 | 실제 | 왜 |
|---|---|---|---|
| 파일 수 | 3 | **4** (`findMyBetStatus.ts` 신설) | 조회 자체(size 100·`find`·실패 삼킴)를 두 화면에 복붙하면, 그 판단을 적은 🔴 주석도 둘로 갈라진다. 실제 호출부가 둘이라 추상화가 아니라 중복 제거다 |
| 훅 입력 이름 | `existingBet?: { status }` | `existingBetStatus?: BetStatus \| null` | 상태 말고는 쓰는 값이 없다. 목록 항목(`MyBet`)의 필드명은 `status` 가 아니라 `betStatus` 라, 계획서 모양대로 두면 화면이 껍데기 객체를 새로 만들어 넘겨야 했다 |
| 훅 출력 | `canEditAmount` 하나 | **둘** (`alreadyPlaced` 추가) | 안내 문구를 낼 조건이 필요하다. 화면이 `existingBetStatus !== 'REJECTED'` 를 다시 적으면 §3-1 의 규칙이 세 곳으로 갈라진다 |
| 상세 화면 상태 이름 | — | `balance` → `entry` | 그 state 가 잔액만 담지 않게 되었다. 이름을 그대로 두면 `balance.existingBetStatus` 가 된다 |

계획서 §3-1 의 판정식·§3-2 의 "거부하지 않는 조회"·§3-4 의 "못 찾으면 막지 않는다" 는
**그대로 따랐다.**

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. 잠금 규칙은 훅 한 곳에만 있다

```ts
// 🔴 REJECTED 는 제외한다. 체인에 들어가지 않았고 예약도 풀린 상태라 다시 걸 수 있다.
const alreadyPlaced = existingBetStatus !== null && existingBetStatus !== 'REJECTED'

const canEditAmount = !alreadyPlaced && !isBusy && !isTerminalFailure && submit.kind !== 'placed'
const canPress = isReady && walletReady && !isBusy && submit.kind !== 'placed'
  && !isTerminalFailure && !alreadyPlaced
```

완료 기준 1·2·4 가 전부 이 세 줄에서 나온다. 화면은 `disabled={!canEditAmount}` 만 쓴다 —
**두 화면이 같은 값을 읽으므로 갈라질 수 없다.**

`isBusy` 도 입력칸을 잠근다. 서명 창이 열린 사이 금액을 고쳐 봐야 접수되는 것은 서명한
금액이고, 화면과 실제가 다른 말을 하게 된다.

### 2-2. 🔴 진입 조회는 `Promise.all` 에 넣되 **거부하지 않게** 넣었다

베팅 화면의 진입 조회는 `Promise.all` 이다. 목록 조회를 그냥 세 번째로 더하면 **하나만
실패해도 전부 거부**되어, 조회 한 번 실패에 **베팅 화면 전체가 오류 화면이 된다**(완료
기준 3 과 정면 충돌). 그래서 거부 자체를 함수 안에서 없앴다.

```ts
export async function findMyBetStatus(userId, eventId, signal): Promise<BetStatus | null> {
  try {
    const page = await betsAdapter.getMyBets(userId, { page: 1, size: LOOKUP_SIZE }, signal)
    return page.items.find((item) => item.eventId === eventId)?.betStatus ?? null
  } catch {
    return null   // 네트워크·401·5xx·취소가 전부 여기로 떨어진다
  }
}
```

`.catch(() => null)` 을 호출부마다 붙이는 대신 함수 안에 둔 이유는, **붙이는 것을 잊으면
화면이 죽는다**는 점이다. 함수가 스스로 계약을 지키면 잊을 자리가 없다.

**따로 부르지 않고 진입 조회에 합류시킨 이유**는 폼이 열리기 전에 답이 와 있어야 하기
때문이다. 나중에 도착하면 금액을 다 입력한 사용자 눈앞에서 입력칸이 잠긴다.

트레이드오프: 이 조회가 느리면 **베팅 화면 진입도 그만큼 느려진다.** 잔액 조회와 같은
서버·같은 인증이라 한쪽만 느릴 이유가 적다고 보고 받아들였다.

### 2-3. 🔴 못 찾으면 막지 않는다 — 이 조회는 권한 판정이 아니다

| 경우 | 기록이 있나 | 처리 |
|---|---|---|
| 네트워크 오류 · 5xx · 401 | 있을 수도 | **막지 않는다** |
| 101번째보다 오래된 베팅 | **있다** | **막지 않는다** |
| 정말 베팅한 적 없음 | 없다 | 막지 않는다 |

막는 쪽으로 기울이면 **한 번도 베팅한 적 없는 사용자가 베팅을 못 한다.** 안 막았을 때의
최악은 오늘과 같다 — 제출 후 409 로 잡히고, 그때는 완료 기준 4 대로 입력칸까지 잠긴다.
**그래서 완료 기준 4 는 미화가 아니라 조회가 놓친 경우의 유일한 방어선이다.**

페이지는 한 번만 부른다(`size: 100`). 한 경기당 베팅이 1건이라 100건 = 서로 다른 100경기고,
두 번 부르면 진입이 느려지는 대신 얻는 것은 드문 경우뿐이다.

### 2-4. 안내 문구는 이미 있던 문구를 쓴다

```
이미 참여한 경기입니다. 한 경기에 한 번만 걸 수 있습니다.   ← app/api/client.ts 의 BET_ALREADY_PLACED
```

서버가 409 로 답할 때 보이는 문구와 **글자까지 같다.** 같은 사실을 들어온 경로에 따라 다른
말로 하면 안 된다(S15P21A503-417 과 같은 판단). 실패가 아니라 상태라 붉은 톤 대신
`border-navy bg-n-50` 을 쓰고 `role="status"` 로 알린다. 다음에 할 일이 그것이라
**내 참가 내역 링크**를 함께 둔다.

입력칸에는 `disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300` 을 더했다 —
배경(`bg-n-0`)이 지정돼 있어 브라우저 기본 회색 처리가 먹지 않아, `disabled` 만으로는 열린
칸과 구분되지 않는다. 값은 두 화면의 제출 버튼이 이미 쓰던 셋 그대로다.

### 2-5. 제출 절차(`handleSubmit`)는 한 글자도 건드리지 않았다

돈이 움직이는 자리라 손대지 않았다. `alreadyPlaced` 일 때 키보드 Enter 로 폼이 제출되어도
**입력칸이 처음부터 잠겨 금액이 빈 문자열**이므로 기존 가드(`check.kind !== 'VALID'`)에서
멈춘다. 일어날 수 없는 경우에 가드를 하나 더 넣지 않았다.

### 2-6. 선택지 선택은 잠그지 않았다

티켓이 말하는 것은 **금액 입력칸과 제출 버튼** 둘이다. 상세 화면에서 선택지는 배당 패널이
받고 주소창(`?option=`)과 동기화되므로, 잠그면 그 흐름까지 건드리게 된다. 골라도 아무 일도
일어나지 않지만 그 이유는 바로 아래 안내가 말한다.

---

## §3. 검증 결과

### 3-1. 정적 검증 — 통과

새 워크트리라 설치·공용 패키지 빌드를 먼저 했다.

```
pnpm install --frozen-lockfile        Done in 54.8s
pnpm --filter @app/shared build       통과
pnpm --filter fe typecheck            통과 (tsc -b, 출력 없음)
pnpm --filter fe lint                 통과 (oxlint, 출력 없음)
npx prettier --check <바꾼 4개 파일>   All matched files use Prettier code style
```

`pnpm depcruise` 는 `--filter be` 라 이 변경과 무관해 돌리지 않았다.

### 3-2. 번들 확인 — 통과 (S15P21A503-633 에서 배운 것)

`fe/.env` 없이 빌드하면 앱 코드가 통째로 트리셰이킹된 죽은 번들이 나온다. 본체에서 `.env`
를 복사해 온 뒤 빌드했다.

```
pnpm --filter fe build        dist/assets/index-*.js  650.98 kB (gzip 179.75 kB)
/api/v1                       번들에 있음
"이미 참여한 경기입니다. 한 경기에 한 번만 걸 수 있습니다."   번들에 있음
"내 참가 내역 보기"                                        번들에 있음
disabled\:bg-n-50:disabled · disabled\:cursor-not-allowed:disabled · disabled\:text-n-300:disabled   CSS 에 있음
```

확인 후 `fe/dist` 는 지웠다. `fe/.env` 는 gitignore 대상이고 `git check-ignore` 로 확인했다.

### 3-3. 화면 확인 — 담당자가 확인했고 통과했다

작성 시점에는 브라우저를 띄울 수단이 없어 코드로만 확인했으나, 그 뒤 **담당자가 개발
서버를 띄워 목업으로 확인했고 전부 통과했다.** 아래 표의 "상태" 는 그 결과다.

| # | 상황 | 상태 |
|---|---|---|
| 1 | `CONFIRMED` 경기 진입 → 둘 다 잠김 | ✅ 담당자 확인 (이벤트 56) |
| 2 | `QUEUED` 경기 진입 → 둘 다 잠김 | ✅ 담당자 확인 (이벤트 57) |
| 3 | `REJECTED` 만 있는 경기 → 잠기지 않음 | 🔴 화면 미확인. 목업 데이터로도 **누를 수 없다** — `REJECTED` 행(이벤트 55·54)의 이벤트가 `CLOSED`·`SETTLED` 라 애초에 폼이 열리지 않는다. 목업을 고치지 않고서는 재현 불가 |
| 4 | 베팅한 적 없는 경기 → 안 잠김 | ✅ 담당자 확인 (이벤트 58·59) |
| 5 | **목록 조회 실패 → 화면이 죽지 않음** | 🔴 화면 미확인. `findMyBetStatus` 가 `try/catch` 로 감싼 단일 `await` 라 거부 경로가 없다는 것은 코드로 확인 |
| 6 | 5 의 상태에서 제출 → 409 후 둘 다 잠김 | 🔴 화면 미확인 (`isTerminalFailure` 가 `canEditAmount` 에 들어 있다) |
| 7 | 마감 경기 제출 → `BET_EVENT_CLOSED` 로 둘 다 잠김 | 🔴 화면 미확인 (같은 경로) |
| 8 | 1~7 을 상세 화면 인라인 베팅에서 반복 | ✅ 담당자 확인. 베팅 화면과 같은 결과 |
| 9 | 린트·타입체크 | ✅ 통과 (§3-1) |

⚠️ **작성자(에이전트)는 브라우저를 띄울 수단이 없어 렌더를 직접 보지 못했다.** 작성자가
확인한 것은 §3-1(린트·타입체크)·§3-2(번들 내용)와 코드 검수까지다. 위 표의 ✅ 는 **담당자의
확인 결과**이고, 🔴 는 목업으로 재현할 자리가 없어 **아무도 확인하지 못한 것**이다.

즉 **완료 기준 1·4 는 실물로 확인됐고, 2·3 은 코드 검수까지다.**

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 목업으로 재현할 자리가 없는 둘이 남았다

§3-3 이다. 담당자 확인으로 1·2·4·8(두 화면 모두)은 닫혔고, **3번(`REJECTED`)과
5~7번(제출 후 터미널 실패)** 이 남았다.

5번(목록 조회 실패)은 목업이 실패하지 않아 재현할 수 없다. `findMyBetStatus` 가 `try/catch`
로 감싼 단일 `await` 라 **거부 경로가 문법적으로 없다**는 것은 코드로 확정했지만, 화면이
실제로 살아 있는 것을 본 것은 아니다.

그리고 이 확인은 **사람이 눈으로 한 것**이라 회귀를 막지 못한다. `fe/` 에 테스트 러너가
없어 지금은 대안이 없다.

### 4-2. `REJECTED` 경로는 실서버에서야 확인된다

목업에 *`OPEN` 인데 내 베팅이 `REJECTED`* 인 조합이 없다. 완료 기준 2 는 코드로만 서 있다.
목업에 그 조합을 한 줄 더하는 것은 이 티켓 범위를 넘어 하지 않았다 — 필요하면 별도 티켓이
맞다.

### 4-3. 조회가 놓치는 구간이 남아 있다

101번째보다 오래된 베팅, 조회 실패, 401 은 전부 "못 찾음" 으로 떨어져 **잠기지 않는다.**
의도한 동작이고(§2-3), 그때 사용자는 제출 후 409 를 받는다. 지금과 같은 경험이지 나빠지는
것은 아니다.

### 4-4. 이벤트별 조회 API 가 있으면 더 정확하다

BE 에 `GET /users/{userId}/bets?eventId=` 같은 것이 생기면 목록 100건 제한이 사라진다.
지금은 **BE 를 건드리지 않는다**는 계획서 §5 를 지켜 기존 목록으로 처리했다.

### 4-5. 진입이 조회 하나만큼 느려진다

잔액 조회와 병렬이라 왕복이 늘지는 않지만, 목록 조회가 유독 느린 서버에서는 폼이 열리는
시점이 그만큼 밀린다. 수치로 재지 못했다.
