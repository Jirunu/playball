# [S15P21A503-239] 지갑 챌린지 문구의 만료 시각 KST 표기 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-239](https://ssafy.atlassian.net/browse/S15P21A503-239) — `[BE] 지갑 챌린지 문구의 만료 시각 KST 표기 변경` |
| **브랜치** | `bugfix/S15P21A503-239-challenge-expiry-kst` (from `develop` @ `bef5cfb`) |
| **계획서** | [`docs/plan/backend/S15P21A503-239-challenge-expiry-kst.md`](../../plan/backend/S15P21A503-239-challenge-expiry-kst.md) |
| **상위 에픽** | `S15P21A503-91` `[DEV] 0.1 유저가 회원가입한다.` |

**한 줄 결과** — MetaMask 서명 창의 만료 표기를 UTC ISO 에서 `2026-09-01 15:13 (KST)` 로
바꿨다. 서버 TZ·로케일·ICU 어느 것에도 의존하지 않는다. 완료 기준 3개를 모두 채웠고,
프론트엔드는 한 줄도 바뀌지 않았다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

### 지갑 챌린지가 뭔가

가입할 때 사용자가 *"이 지갑 주소는 내 것"* 이라고 주장한다. 그 말을 믿으려면 **그 주소의
개인키로만 만들 수 있는 서명**을 받아야 한다. 그래서 서버가 문구를 하나 만들어 내려주고,
사용자가 MetaMask 로 거기에 서명해서 돌려보낸다. 서버는 서명에서 주소를 역으로 복구해
주장한 주소와 같은지 본다.

```text
① 서버 → 사용자 :  "이 문구에 서명해 주세요"   (문구 = message)
② 사용자         :  MetaMask 창에서 문구를 읽고 [서명] 클릭
③ 사용자 → 서버 :  문구 + 서명 + 논스
④ 서버           :  문구를 **다시 만들어** 서명에서 주소를 복구 → 대조
```

**④가 이 티켓의 전부를 설명한다.** 서버는 ①에서 보낸 문구를 저장하지 않는다(저장소 없는
stateless 설계, S15P21A503-168). 그래서 검증할 때 **같은 함수로 문구를 다시 만든다.**

### 그래서 "한 바이트"가 왜 중요한가

서명 검증은 문구를 해시해서 계산한다. **문구가 한 글자만 달라도 전혀 다른 주소가 복구된다.**
"비슷하다" 는 개념이 없다 — 같거나, 완전히 틀리거나 둘 중 하나다.

이 문서에서 `Intl` 을 쓰지 않은 이유(§2-2)도, 초를 잘라도 괜찮은 이유(§2-3)도 전부 여기서 나온다.

### 만료가 두 군데 있다 — 이걸 구분해야 한다

논스 발급 응답(`POST /api/v1/auth/wallet-nonce`)에 만료 시각이 **두 번** 실린다.

| | ① 문구 안의 `만료:` 줄 | ② 응답 필드 `expiresAt` |
|---|---|---|
| 어디 | `message` 문자열의 4번째 줄 | 봉투의 별도 필드 |
| 무엇 | **서명 대상 바이트의 일부** | 화면 안내용 데이터 |
| 보는 사람 | MetaMask 창의 사용자 | 프론트엔드 코드 |
| 한 글자 바뀌면 | **가입이 실패한다** | 아무 일도 없다 |
| **이번에** | **KST 로 바꿨다** | **ISO 그대로 뒀다** |

```text
{
  "nonce": "Koq1CFaK4i8UFVJFI3TaSw.1788243192.TmlNuPovGX...",
  "message": "예측 서비스 지갑 소유권 확인\n주소: 0xf39f…\n논스: Koq1…\n만료: 2026-09-01 15:13 (KST)",
  "expiresAt": "2026-09-01T06:13:12.000Z"
}                  ↑ ②는 ISO 그대로. 프론트가 new Date() 로 파싱한다
```

②를 건드리면 프론트가 즉시 깨진다 — `fe/src/features/auth/lib/nonceExpiry.ts` 가 이 값을
`new Date(expiresAt)` 로 파싱하고, **읽을 수 없는 값은 만료로 간주**하도록 되어 있어서
서명 단계 자체가 막힌다. 그 파일 주석이 *"응답의 expiresAt 은 화면 안내용이라 브라우저
시간대로 바꿔도 된다"* 라고 계약을 명시해 두었고, 지킬 쪽은 백엔드다.

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 바뀐 파일 3개

```text
be/src/modules/auth/
├── wallet-challenge.ts              ← 실제 변경. 함수 1개 + 상수 1개 추가, 1줄 교체
├── wallet-challenge.spec.ts         ← 기대값 갱신 + 날짜 경계 테스트 1건 추가
└── dto/
    └── wallet-nonce.response.dto.ts ← Swagger 예시 문구 갱신
```

프론트엔드·마이그레이션·환경변수·의존성 변경은 **없다.**

### 1-2. 왜 파일이 3개뿐인가 — 형식을 아는 곳이 하나라서

실행되는 코드에서 문구 형식을 아는 것은 **함수 하나뿐**이다.

```text
be/src/modules/auth/wallet-challenge.ts
├─ computeChallengeMac()      HMAC 계산       ← 168·169 공용
├─ formatKstExpiry()          만료 표기       ← 이번에 추가 (private)
├─ buildChallengeMessage()    문구 조립       ← 168·169 공용
├─ issueWalletChallenge()     발급  (168)  ─┐
└─ verifyWalletChallenge()    검증  (169)  ─┴─ 둘 다 buildChallengeMessage 를 부른다
```

발급(168)과 검증(169)이 **같은 파일 안에 같이 있고, 같은 조립 함수를 부른다.** 파일 상단
주석 30~33행이 그 설계 의도를 적어 두었다.

> 발급과 검증을 한 파일에 마주 보게 둔다. 논스 형식과 문구 조립을 아는 곳이 하나여야 하기
> 때문이다. **서명 검증은 바이트가 하나만 달라도 실패하므로 구현이 두 벌이면 반드시 어긋난다.**

호출 경로를 펼치면 이렇다. `auth.service.ts` 도 `auth.controller.ts` 도 문구가 몇 줄인지,
`만료:` 라는 글자가 있는지 **전혀 모른다.** 받아서 넘길 뿐이다.

```text
발급:  auth.controller → auth.service → issueWalletChallenge()  → buildChallengeMessage()
검증:  auth.controller → auth.service → verifyWalletChallenge() → buildChallengeMessage()
                                                                   ↑ 같은 함수
```

**그래서 조립 함수 하나만 고치니 발급·검증이 자동으로 같이 바뀌었다.** 완료 기준 2("발급과
검증이 같은 문구를 만든다")가 새 코드가 아니라 **기존 구조**로 보장된다. 만약 두 곳에 나뉘어
있었다면 한쪽만 고쳤을 때 *"발급은 KST, 검증은 UTC"* 가 되어 **모든 가입이 실패**했을 것이다.

### 1-3. 형식을 "복제해 둔" 곳 — 나머지 두 파일이 이것

위 원칙의 예외다. 함수를 부르지 않고 형식을 자기가 다시 적어 둔 자리라 손이 갔다.

| 위치 | 성격 | 안 고치면 |
|---|---|---|
| `wallet-challenge.spec.ts` | 문구 4줄 전체를 단언 | **테스트가 깨져서 알려준다** |
| `wallet-nonce.response.dto.ts` | Swagger `example` (실행 안 되는 문자열) | **안 깨지고 문서만 조용히 거짓말한다** |
| `be/test/*.e2e-spec.ts` | 응답의 `message` 를 받아서 그대로 서명 | **아무 일도 없다 — 형식을 모른다** |

세 번째가 안 깨지는 이유가 중요하다. e2e 는 문구를 **검사하지 않고 사용한다** — 실제
사용자(프론트 + MetaMask)와 같은 방식이다. 그래서 이건 고칠 대상이 아니라 **다 고친 뒤
서명 왕복이 실제로 성립하는지 확인하는 도구**가 됐다(§3-5).

```text
spec :  message 를 "검사한다"   →  형식을 안다   →  깨진다      → 고쳤다
e2e  :  message 를 "사용한다"   →  형식을 모른다 →  안 깨진다   → 검증 수단으로 썼다
```

`packages/test-vectors` 에도 챌린지 문구 픽스처는 없었다(grep 확인).

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `formatKstExpiry()` — 새로 추가한 private 함수

`be/src/modules/auth/wallet-challenge.ts`

```ts
/** 한국은 서머타임이 없어 오프셋이 영구히 +09:00 이다. */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function formatKstExpiry(expiresAt: Date): string {
  // 9시간 민 시각을 UTC 로 읽으면 그 자체가 KST 벽시계다.
  const shifted = new Date(expiresAt.getTime() + KST_OFFSET_MS);
  return `${shifted.toISOString().slice(0, 16).replace('T', ' ')} (KST)`;
}
```

동작을 한 줄씩 풀면 이렇다.

```text
입력                   2026-09-01T06:13:12.000Z   (Date)
getTime() + 9시간   →  2026-09-01T15:13:12.000Z   (epoch 밀리초 덧셈)
toISOString()       →  '2026-09-01T15:13:12.000Z'
slice(0, 16)        →  '2026-09-01T15:13'
replace('T', ' ')   →  '2026-09-01 15:13'
+ ' (KST)'          →  '2026-09-01 15:13 (KST)'
```

**핵심은 "UTC 로 9시간을 민 다음 UTC 로 읽는다" 는 것이다.** 시간대 변환 API 를 쓰지 않고
epoch 밀리초 산술로만 처리했다. `KST_OFFSET_MS` 를 상수로 고정할 수 있는 이유는 한국에
서머타임이 없기 때문이다 (1988년 이후).

`export` 하지 않았다. `buildChallengeMessage` 밖에서 부를 일이 없고, 밖에서 부를 수 있게
만들면 "문구 형식을 아는 곳이 하나" 라는 §1-2 의 성질이 깨진다.

### 2-2. 왜 `Intl` 도 `toLocaleString` 도 쓰지 않았나

**이 티켓의 유일한 설계 판단이다.** JS 에서 `Date` 를 사람이 읽는 문자열로 바꾸는 방법이
셋인데, **결과를 무엇이 결정하는지**가 다르다.

| 방법 | 출력 예 | 결과를 결정하는 것 |
|---|---|---|
| `toISOString()` | `2026-01-01T00:05:00.000Z` | **아무것도 없다.** ECMAScript 명세가 글자 하나까지 못박음 |
| `toLocaleString()` | `2026. 1. 1. 오전 9:05` | **실행 환경의 기본 로케일 + 기본 시간대** |
| `Intl.DateTimeFormat(로케일, 옵션)` | 옵션에 따라 | 지정한 로케일·시간대 + **엔진에 번들된 ICU 데이터** |

**`toLocaleString()` 은 후보가 아니었다.** 인자를 안 주면 OS·프로세스 환경을 그대로 따라간다.

```js
const d = new Date('2026-01-01T00:05:00.000Z');

d.toLocaleString();  // 내 PC (TZ=Asia/Seoul, ko-KR)        : '2026. 1. 1. 오전 9:05:00'
d.toLocaleString();  // CI 컨테이너 (TZ 미설정=UTC, en-US)  : '1/1/2026, 12:05:00 AM'
```

같은 코드, 같은 입력, 다른 결과다. 완료 기준 1이 *"서버 TZ·로케일에 의존하지 않는다"* 라고
못박은 것이 정확히 이 성질이다.

**`Intl.DateTimeFormat` 은 진지한 후보였다.** 로케일과 시간대를 명시할 수 있어서
환경 의존이 사라지는 것처럼 보인다.

```js
new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', /* … */ }).format(d);
// '2026-01-01 09:05'
```

그런데 **실제로 뱉는 글자는 내 코드가 아니라 Node 안에 번들된 ICU 데이터가 정한다.** ICU 는
유니코드 컨소시엄의 로케일 데이터베이스이고 Node 버전을 따라 올라간다. 관념적 걱정이 아니라
**ICU 72(2022)** 가 실제로 이런 변경을 했다.

```text
ICU 71 이하 :  '1/1/2026, 12:05 AM'     ← AM 앞이 일반 공백      U+0020
ICU 72 이상 :  '1/1/2026, 12:05 AM'     ← AM 앞이 좁은 비줄바꿈 공백 U+202F
```

**눈으로는 완전히 같고 바이트는 다르다.** Node 를 올린 것만으로 전 세계에서 스냅샷 테스트가
깨졌던 건이다.

§0 에서 말한 "한 바이트" 가 여기서 청구된다.

```text
발급 컨테이너 (Node 22.11, ICU 76) →  '만료: 2026-01-01 09:05 (KST)'
검증 컨테이너 (Node 22.14, ICU 77) →  '만료: 2026-01-01 09:05 (KST)'
                                       ↑ 눈으로 같은데 한 글자가 다르면
                                         엉뚱한 주소가 복구되어 가입이 거부된다
```

지금은 인스턴스가 하나라 드러나지 않는다. **롤링 업데이트로 두 버전이 잠깐 공존하거나
인스턴스를 늘리는 순간** 간헐적으로 가입이 실패하고, 재현도 원인 파악도 최악인 버그가 된다.

산술 방식은 입력이 `epoch 밀리초` 하나뿐이고 `toISOString()` 은 명세가 글자를 못박았다.
**로케일도 `TZ` 도 ICU 도 개입할 자리가 없다.** 날짜 라이브러리(dayjs·date-fns)도 같은
이유로 넣지 않았다 — 3줄로 되는 일에 의존성과 버전 변수를 늘릴 이유가 없다.

> 한 문장으로: `Intl` 은 *"사람이 보는 시각을 예쁘게"* 를 위한 도구다. 여기서 만드는 건
> *"두 프로세스가 바이트 단위로 똑같이 재현해야 하는 문자열"* 이라 용도가 다르다.

### 2-3. 초를 버린 것에 대해

`slice(0, 16)` 이라 분까지만 남고 초는 잘린다. 티켓이 지정한 형식이 그렇다. 두 가지를
확인했다.

- **검증은 성립한다.** 발급도 검증도 논스 안의 **같은 `exp`** 로 **같은 함수**를 부르므로
  잘린 결과가 양쪽에서 동일하다. `exp` 자체는 초 정밀도 그대로 논스에 남아 있고, 만료
  판정(`expiresAt.getTime() <= now.getTime()`)도 초 단위 그대로다.
  **표기와 판정 근거는 애초에 별개다.**
- **잘리는 방향이 안전하다.** 내림이라 사용자가 보는 시각이 실제 만료보다 최대 59초
  **이르다.** 반대(올림)였다면 "아직 안 지났는데" 하고 눌렀다가 실패했을 것이다.

### 2-4. `buildChallengeMessage` — 한 줄 교체

```diff
  return [
    '예측 서비스 지갑 소유권 확인',
    `주소: ${walletAddress}`,
    `논스: ${nonce}`,
-   `만료: ${expiresAt.toISOString()}`,
+   `만료: ${formatKstExpiry(expiresAt)}`,
  ].join('\n');
```

시그니처도 인자도 그대로다. `issueWalletChallenge` 와 `verifyWalletChallenge` 의 본문은
**한 글자도 바뀌지 않았다.**

### 2-5. `wallet-challenge.spec.ts` — 기대값을 손으로 박았다

**바뀐 것 ①** — 기존 테스트의 마지막 줄이 응답 필드를 보간하고 있었다.

```diff
- const { nonce, message, expiresAt } = issueWalletChallenge(SECRET, ADDRESS, NOW);
+ const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);

  expect(message.split('\n')).toEqual([
    '예측 서비스 지갑 소유권 확인',
    `주소: ${ADDRESS}`,
    `논스: ${nonce}`,
-   `만료: ${expiresAt}`,
+   // NOW(2026-01-01T00:00:00Z) + TTL 5분 = 00:05Z → KST 09:05
+   '만료: 2026-01-01 09:05 (KST)',
  ]);
```

이 테스트는 지금까지 *"① 문구의 만료 == ② 응답 필드 expiresAt"* 을 단언하고 있었다.
**이 티켓이 하는 일이 정확히 그 둘을 갈라놓는 것**이라 깨졌고, 깨진 것이 맞다.

기대값을 **보간하지 않고 문자열로 박은 것**이 요점이다. 보간하면 *"함수가 만든 값과 함수가
만든 값이 같다"* 는 동어반복이 되어 형식이 조용히 바뀌어도 아무도 안 깨진다. 이 파일
9~10행 주석이 그 이야기다 — *"형식이 조용히 바뀌면 깨지는 것은 테스트가 아니라 유저의
가입이다."*

**바뀐 것 ②** — 날짜 경계 테스트를 하나 추가했다.

```ts
it('UTC 밤에 발급하면 KST 로 날짜가 넘어간다', () => {
  const { message } = issueWalletChallenge(
    SECRET, ADDRESS, new Date('2026-01-01T22:00:00.000Z'),
  );
  expect(message).toContain('만료: 2026-01-02 07:05 (KST)');
});
```

9시간 시프트에서 **유일하게 틀릴 수 있는 지점**이 날짜 넘김이라서다. UTC 로는 1일 22:05,
KST 로는 2일 07:05 다.

**추가하지 않은 것** — "서버 TZ 를 바꿔도 같은 결과" 를 단언하는 테스트는 넣지 않았다.
Jest 는 프로세스 시작 시점의 `TZ` 로 고정되어 테스트 안에서 `process.env.TZ` 를 바꿔도
반영되지 않는다. 억지로 만들면 실질 단언이 없는 껍데기 테스트가 된다. **대신 파일 전체를
다른 `TZ` 로 여러 번 돌려서 확인했다**(§3-2). 이 사실을 describe 위 주석에 남겼다.

### 2-6. `wallet-nonce.response.dto.ts` — Swagger 예시

```diff
- '만료: 2026-01-01T00:00:00.000Z',
+ '만료: 2026-01-01 09:00 (KST)',
```

이건 **실행되지 않는 문자열**이라 안 고쳐도 코드는 돌고 테스트도 통과한다. 하지만 그대로
두면 **문서가 거짓말을 한다.** 지금 S15P21A503-273(회원가입~로그아웃 연동 검증)이 진행
중인데, 그 담당자가 Swagger 를 보고 ISO 를 기대했다가 실제 응답이 KST 면 없는 버그를 쫓게
된다. **문서 오차는 남의 시간으로 청구된다.**

> **09:05 가 아니라 09:00 인 이유** — 이 DTO 예시의 논스는 `exp` 가 `1767225600` 이고,
> 그건 `2026-01-01T00:00:00Z` 다(같은 DTO 의 `expiresAt` 예시와 일치). KST 로 09:00 이다.
> 처음에 spec 값(09:05)을 그대로 옮겼다가 예시 안에서 논스·`expiresAt`·문구가 서로
> 어긋나는 것을 발견해 바로잡았다.

같은 `@ApiProperty` 의 설명 문장에 한 줄을 덧붙여 §0 의 구분을 문서에도 남겼다.

```diff
- 'MetaMask 창에 이 문자열이 그대로 뜬다.',
+ 'MetaMask 창에 이 문자열이 그대로 뜬다. 마지막 줄의 만료는 사람이 읽는 **KST 표기**라 '
+ '아래 `expiresAt`(ISO)과 같은 시각을 다른 형식으로 적은 것이다.',
```

`expiresAt` 필드 자신의 설명(`만료 시각 (ISO 8601)`)은 **손대지 않았다.** 그건 ②이고
실제로 ISO 로 남는다. 두 예시가 눈에 띄게 다른 형식이 되면서, 문서를 읽는 사람이 §0 의
구분을 저절로 알아채게 됐다.

## 3. 검증 결과

전부 실제로 돌린 것이다.

### 3-1. 단위 테스트 — 완료 기준 1·3

```bash
pnpm --filter be exec jest src/modules/auth/wallet-challenge.spec.ts
```

```text
Test Suites: 1 passed, 1 total
Tests:       28 passed, 28 total
```

### 3-2. 서버 TZ 무관 — 완료 기준 1의 핵심

같은 파일을 **서로 다른 오프셋 네 개**로 돌렸다. 로컬 시각 getter 를 쓰는 구현이라면 이 중
하나만 달라도 반드시 깨진다.

> **⚠️ Windows 에서 `TZ` 에 IANA 이름을 쓰면 조용히 무시된다.** 처음에
> `TZ=America/New_York` · `TZ=Australia/Sydney` 로 돌렸는데, 확인해 보니 Node 가 그 값을
> 해석하지 못하고 **시스템 시간대(Asia/Seoul)로 그대로 떨어졌다.** 즉 같은 시간대에서 세
> 번 돌린 셈이었다. 아래 명령으로 확인할 수 있다.
>
> ```bash
> TZ=America/New_York node -e "console.log(new Date().getTimezoneOffset())"   # -540 (한국)
> TZ=EST5EDT          node -e "console.log(new Date().getTimezoneOffset())"   #  240 (진짜 -04:00)
> ```
>
> **POSIX 형식(`EST5EDT`·`PST8PDT`·`UTC`)은 정상 동작한다.** 이 저장소에서 TZ 를 바꿔
> 검증할 때는 IANA 이름이 아니라 POSIX 형식을 쓴다.

```bash
              pnpm --filter be exec jest src/modules/auth/wallet-challenge.spec.ts
TZ=UTC        pnpm --filter be exec jest src/modules/auth/wallet-challenge.spec.ts
TZ=EST5EDT    pnpm --filter be exec jest src/modules/auth/wallet-challenge.spec.ts
TZ=PST8PDT    pnpm --filter be exec jest src/modules/auth/wallet-challenge.spec.ts
```

```text
TZ=<시스템>  offsetMin=-540 (+09:00)  → Tests: 28 passed, 28 total
TZ=UTC       offsetMin=   0 ( 00:00)  → Tests: 28 passed, 28 total
TZ=EST5EDT   offsetMin= 240 (−04:00)  → Tests: 28 passed, 28 total
TZ=PST8PDT   offsetMin= 420 (−07:00)  → Tests: 28 passed, 28 total
```

실제 출력 문자열도 직접 찍어 대조했다. 입력은 `2026-09-01T06:08:12.000Z` 이고 만료는 그
5분 뒤(`06:13:12Z`)다. 어느 시간대에서 돌려도 같다.

```text
만료: 2026-09-01 15:13 (KST)
```

**티켓이 예시로 든 형식(`만료: 2026-09-01 15:13 (KST)`)과 글자까지 같다.**

전체 문구는 이렇게 나온다.

```text
예측 서비스 지갑 소유권 확인
주소: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
논스: Koq1CFaK4i8UFVJFI3TaSw.1788243192.TmlNuPovGX6XgwQJz4-uNJeZihM8D9qm0vd2NskPNls
만료: 2026-09-01 15:13 (KST)
```

### 3-3. 백엔드 단위 테스트 전체 — 무회귀

```bash
pnpm --filter be exec jest
```

```text
Test Suites: 23 passed, 23 total
Tests:       372 passed, 372 total
```

### 3-4. 라운드트립 — 완료 기준 2

기존 테스트 두 건이 **수정 없이** 통과했다. 이게 발급·검증이 같은 문구를 만든다는 증거다.

| 테스트 | 무엇을 확인하나 |
|---|---|
| `'같은 입력이면 발급 때와 똑같은 문구가 나온다'` | `buildChallengeMessage` 를 다시 불러도 발급 때와 동일 |
| `verifyWalletChallenge` 정상 서명 케이스 | 실제 개인키로 진짜 서명을 만들어 왕복 (목 아님) |

### 3-5. e2e — 완료 기준 2를 실경로에서

```bash
pnpm --filter be test:e2e
```

```text
Test Suites: 1 skipped, 13 passed, 13 of 14 total
Tests:       10 skipped, 6 todo, 203 passed, 219 total
```

`my-profile.e2e-spec.ts` 의 `signUpA()` 가 **논스 발급 → 새 형식 문구에 서명 → 가입**까지
HTTP 로 실제 왕복한다. 이 테스트들은 문구 형식을 모르고 응답의 `message` 를 그대로
서명하므로(§1-3), 통과했다는 것은 **새 형식으로 발급된 문구가 검증까지 성립한다**는 뜻이다.

> 출력에 `Error: DB 접속 문자열: postgresql://…` 이 찍히는데, 이건 실패가 아니다.
> `app.e2e-spec.ts` 의 `BoomController` 가 **에러 필터가 접속 문자열을 응답으로 흘리지
> 않는지** 보려고 일부러 던지는 픽스처이고, 그 로그는 필터가 서버 로그에만 남기는 것이다.

### 3-6. 린트·타입체크 — MR 직전 각 1회

```bash
pnpm lint       # be, @app/shared → Done (경고·오류 없음)
pnpm typecheck  # be, fe, contracts, @app/shared → 전부 Done
```

### 3-7. 완료 기준 대조

| # | 완료 기준 | 결과 | 근거 |
|---|---|---|---|
| 1 | 논스의 `exp` 만으로 결정되는 고정 +09:00 표기 (서버 TZ·로케일 무관) | ✅ | §3-2 — 4개 시간대에서 동일 출력 |
| 2 | 발급과 검증이 같은 문구를 만들어 서명 검증이 통과 | ✅ | §3-4 라운드트립 · §3-5 e2e 203건 |
| 3 | `wallet-challenge.spec.ts` 와 `wallet-nonce.response.dto.ts` 예시 갱신 | ✅ | §2-5 · §2-6 |

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 실행하지 못한 검증 — MetaMask 실물 확인

계획서 §4-7 의 *"MetaMask 서명 창에 `만료: … (KST)` 가 뜨고 프론트 카운트다운과 같은 시각인지"*
는 **아직 눈으로 보지 못했다.** 브라우저·지갑 확장·로컬 hardhat 노드가 함께 필요하다.

문자열 자체는 §3-2 에서 확인했고, 프론트는 이 값을 가공 없이 그대로 지갑에 넘기므로
(`fe/src/features/auth/adapters/httpAuthAdapter.ts` → `authApi.requestWalletNonce`)
화면에서 달라질 여지는 없다. 다만 **실물 확인은 남아 있다.**

**S15P21A503-273(회원가입~로그아웃 전 구간 백엔드 연동 검증)이 진행 중이므로 그 검증에
포함해 확인하는 것이 자연스럽다.** 이 MR 이 273 보다 먼저 머지되면, 273 담당자는 어긋난
시각을 아예 보지 않게 된다.

### 4-2. Swagger 화면 대조도 미실행

계획서 §4-6(`/api/v1/docs` 에서 예시와 실제 응답 대조)은 서버를 띄우지 않아 실행하지 못했다.
대신 **DTO 예시 문자열과 실제 출력을 코드 수준에서 직접 대조**했다 — 예시의 `exp`
(`1767225600` = `2026-01-01T00:00:00Z`)를 실제 함수에 넣으면 `2026-01-01 09:00 (KST)` 가
나오고, 이는 커밋한 예시와 일치한다(§2-6).

### 4-3. 배포 순간의 논스 실패 — 조치하지 않았다

티켓이 *"배포 시점에 이전 형식으로 발급된 논스(최대 5분)는 검증에 실패한다"* 라고 적어
두었다. 코드를 따라가 영향을 확인했고, **조치하지 않기로 했다.**

**누가 걸리나**

```text
논스 발급 ──── 서명 완료 ──────── [배포] ──────── 가입 제출
   (구 형식 문구에 서명)                          (신 형식으로 검증)
   └──────── 이 구간에 있던 사람만. 최대 5분(TTL) ────────┘
```

"5분 안에 가입한 모든 사람" 이 아니라 **논스를 받아 서명까지 마쳤는데 아직 제출을 안 누른**
사람뿐이다. 실질적으로 수 초짜리 창이다.

**어떤 코드가 나오나** — `NONCE_EXPIRED` 가 아니라 **`SIGNATURE_INVALID`** 다.

```text
1. 논스 형식 파싱          → 정상 (논스 자체는 안 바뀌었다)
2. exp 만료 확인           → 통과 (아직 안 지났다)
3. buildChallengeMessage   → 신 형식 문구를 만든다        ← 여기서 갈린다
4. verifyMessage(신문구, 구서명) → 엉뚱한 주소가 복구된다
5. recovered !== claimed   → SIGNATURE_INVALID
```

**사용자가 보는 것** — 프론트가 이 코드를 이미 처리하고 있다
(`fe/src/features/auth/components/SignupSubmitStep.tsx:52`).

```ts
[AUTH_ERROR_CODES.SIGNATURE_INVALID]: {
  message: '지갑 서명을 확인할 수 없습니다. 서명 단계로 돌아가 다시 서명해 주세요.',
  retryAt: 'signature',
},
```

`retryAt` 이 `'signature'` 라서 **입력한 회원정보도 연결한 지갑도 그대로 남고, 서명만 다시**
하면 된다. 처음부터 다시 하는 게 아니라 클릭 두 번이다.

| | |
|---|---|
| 창의 길이 | 최대 5분, 실질 수 초 |
| 현재 dev 환경 | **실사용자 0명 → 영향 없음** |
| 로컬 | 각자 자기 서버를 껐다 켜는 것이라 해당 없음 |
| 복구 | 자가 치유. 5분 뒤 구 형식 논스는 전부 자연 만료 |
| 데이터 영향 | 없음. 실패는 DB 쓰기 이전 단계다 |

무중단이 필요하다면 검증 때 신·구 문구를 둘 다 시도하고 나중에 구 분기를 지우는 방법이
있다. **하지 않았다** — 실사용자 0명인 환경에서 수 초짜리 창을 없애자고 **인증 핵심 경로에
임시 분기**를 넣는 거래이고, "나중에 지운다" 는 약속이 잊히면 *"두 문구 중 하나만 맞아도
통과한다"* 는 영구 부채가 된다.

**남은 운영 수칙 하나: 시연·평가 직전에는 재배포하지 않는다.**

### 4-4. 감수한 것 — 해외 시간대 브라우저

서명 문구는 KST 고정이고, 프론트 카운트다운(`nonceExpiry.ts` 의 `formatExpiry`)은 브라우저
시간대를 따른다. 한국에서는 두 값이 일치한다. 해외 시간대 브라우저에서는 9시간 어긋나
보이지만, 문구에 `(KST)` 가 명시되어 있어 무엇을 보고 있는지는 알 수 있다. 그대로 뒀다.

### 4-5. 범위 밖이라 건드리지 않은 것

- **`expiresAt` 응답 필드** — ISO 유지. 프론트 계약이다(§0)
- **`fe/` 전체** — 한 줄도 바뀌지 않았다
- **논스 형식 · HMAC 재료 · TTL(5분)** — 표기 변경이지 프로토콜 변경이 아니다
- **문구의 EIP-712 구조화 서명 전환** — 별건이고 168·169 를 다시 여는 일이다
