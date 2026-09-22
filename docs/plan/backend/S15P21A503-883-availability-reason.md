# S15P21A503-883 · 중복확인 응답에 거절 사유 추가

| | |
|---|---|
| 티켓 | [S15P21A503-883](https://ssafy.atlassian.net/browse/S15P21A503-883) · 작업 · `BE` · Medium · SP 2 · 5주차 스프린트 |
| 브랜치 | `feature/S15P21A503-883-availability-reason` (`develop` 기준) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.` |
| 관련 | [-861](https://ssafy.atlassian.net/browse/S15P21A503-861) (사용 금지어 검사, 이 티켓을 남긴 자리) · [-884](https://ssafy.atlassian.net/browse/S15P21A503-884) `[FE] 아이디·닉네임 거절 사유별 안내 문구` (임지영, 짝 티켓) · [-167](https://ssafy.atlassian.net/browse/S15P21A503-167) (중복확인 API 원본) |

**완료 기준**

1. `AvailabilityResponseDto` 에 `reason` 을 더한다 — `DUPLICATED` · `IMPERSONATION` · `PROFANITY`
2. `available: true` 면 `reason` 이 없다
3. 뒤의 두 값은 `common/moderation/restricted-name.ts` 의 `NameViolation` 을 그대로 내보낸다 — 판정을 새로 쓰지 않는다
4. 중복 판정이 금지어보다 뒤라는 현재 순서를 유지한다 (금지어면 DB 를 치지 않는다)
5. Swagger 의 "중복만 보는 것이 아니다" 절을 새 계약으로 고친다

---

## 1. 왜 이 작업이 필요한가

`GET /auth/availability` 의 응답은 `{ available }` 뿐이다. [-861](https://ssafy.atlassian.net/browse/S15P21A503-861) 이 이 경로에 **사용 금지어
판정**(운영 주체 사칭어 · 욕설)을 얹으면서, 성격이 다른 두 거절이 같은 `false` 로 합쳐졌다.

화면은 `false` 를 **"이미 사용 중이에요"** 한 문구로 그린다. 그래서 `admin09` 를 친 사용자는
*"누가 먼저 썼구나"* 로 읽고 `admin1` · `admin2` 를 계속 시도한다. **막히기는 막히지만 빠져나갈
길이 안 보인다** — 아무리 숫자를 바꿔도 접두사 `admin` 이 계속 걸리기 때문이다.

-861 의 결과 문서가 이것을 **후속 티켓 후보 1순위**로 남겼고, 코드 주석 세 군데(서비스 ·
컨트롤러 Swagger · e2e 스펙)가 *"이유를 실으려면 FE 와 짝으로 가야 한다"* 고 적어 두었다.
그 짝이 [-884](https://ssafy.atlassian.net/browse/S15P21A503-884) 로 서 있다.

## 2. 현재 상태

### 2-1. 지금의 계약

```
GET /api/v1/auth/availability?field=loginId&value=admin09
→ 200 { "data": { "available": false } }
```

| 거절 이유 | 지금 응답 | 화면 문구 | 사용자가 해야 할 일 |
|---|---|---|---|
| 이미 쓰는 사람이 있다 | `available: false` | "이미 사용 중이에요" | 다른 값 |
| 사칭어 (`admin09`) | `available: false` | "이미 사용 중이에요" | **다른 계열의 값** |
| 욕설 (`tlqkf`) | `available: false` | "이미 사용 중이에요" | **다른 계열의 값** |

### 2-2. 판정이 이미 사유를 알고 있다

[`restricted-name.ts`](../../../be/src/common/moderation/restricted-name.ts) 는 사유를 구분해서 돌려주는 함수를 이미 갖고 있다.

```ts
export type NameViolation = 'IMPERSONATION' | 'PROFANITY';
export function findNameViolation(value: string): NameViolation | null;
export function isNameAllowed(value: string): boolean;   // findNameViolation(v) === null
```

가입·내 정보 수정은 `assertNameAllowed` 를 거쳐 `findNameViolation` 의 사유로 **문구를 가른다.**
중복확인만 `isNameAllowed` 로 사유를 **버리고 있다.** 새로 판정할 것이 없고, 버리는 것을 안
버리면 된다.

### 2-3. 부르는 쪽

| 계층 | 파일 | 지금 |
|---|---|---|
| 컨트롤러 | [`auth.controller.ts:82`](../../../be/src/modules/auth/auth.controller.ts) | `{ available }` 을 만들어 돌려준다 |
| 서비스 | [`auth.service.ts:131`](../../../be/src/modules/auth/auth.service.ts) | `isAvailable(): Promise<boolean>` |
| FE | [`authApi.ts`](../../../fe/src/features/auth/api/authApi.ts) `parseAvailability` | `value.available` 만 읽는다. **모르는 키는 무시한다** |

FE 는 `reason` 이 늘어도 깨지지 않는다 — 칸을 더하는 쪽은 안전하고, 실제로 읽는 것은 -884 다.

## 3. 무엇을 할 것인가

### 3-1. `be/src/common/moderation/restricted-name.ts`

`NameViolation` 을 **런타임 목록에서 파생**시킨다. 사유 목록을 응답 DTO 가 Swagger `enum` 으로
써야 하는데, 타입만 있으면 값 목록을 **손으로 한 벌 더 적게 된다.**

```ts
export const NAME_VIOLATIONS = ['IMPERSONATION', 'PROFANITY'] as const;
export type NameViolation = (typeof NAME_VIOLATIONS)[number];
```

`isNameAllowed` 를 **지운다.** 유일한 호출자가 `auth.service.ts` 이고 이 작업으로 사라진다
(`restricted-name.spec.ts` 의 해당 `describe` 블록도 같이 지운다). `findNameViolation` 이
같은 것을 더 많은 정보로 답하므로 남겨 둘 이유가 없다.

### 3-2. `be/src/modules/auth/dto/availability.response.dto.ts`

```ts
export const AVAILABILITY_REASONS = ['DUPLICATED', ...NAME_VIOLATIONS] as const;
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number];
```

`reason` 칸을 더한다.

**🔴 키는 항상 싣고, 통과면 `null` 이다.** 완료 기준 2의 *"reason 이 없다"* 를 `null` 로
읽는다. 키 자체를 빼면 FE 가 **"이 배포는 아직 안 내려준다"(`undefined`)** 와 **"거절 사유가
없다"(통과)** 를 구분할 수 없다. -884 가 BE 배포보다 먼저 나갈 수 있으므로 그 구분이 실제로
필요하다. 저장소도 같은 식이다 — `supportedTeam` · `profileImageCid` 가 `nullable: true` 로
항상 실린다.

### 3-3. `be/src/modules/auth/auth.service.ts`

`isAvailable` → **`checkAvailability`** 로 이름을 바꾸고 응답 DTO 를 그대로 돌려준다. 불리언이
아닌 것을 `is-` 로 부르면 읽는 사람이 속는다.

```ts
async checkAvailability(field, value): Promise<AvailabilityResponseDto> {
  const violation = findNameViolation(value);
  if (violation !== null) return { available: false, reason: violation };

  const found = /* 기존 findUnique 그대로 */;
  return found === null
    ? { available: true, reason: null }
    : { available: false, reason: 'DUPLICATED' };
}
```

**순서를 그대로 둔다** (완료 기준 4) — 금지어면 `findUnique` 전에 돌아간다. 어차피 거절할 값에
질의를 태울 이유가 없고, 이 경로는 입력할 때마다 도는 공개 엔드포인트다.

사유를 버린다고 적어 둔 메서드 주석(`auth.service.ts:116~130`)을 새 계약으로 고친다.

### 3-4. `be/src/modules/auth/auth.controller.ts`

서비스 반환을 그대로 돌려준다. Swagger 의 *"🔴 중복만 보는 것이 아니다 … 응답에 이유를 실을
자리가 없어 두 경우가 합쳐진다"* 절을 **세 사유 표로 바꾼다** (완료 기준 5). 화면이 사유별로
다른 문구를 그려야 한다는 것, `available: true` 면 `null` 이라는 것을 적는다.

### 3-5. 스펙

| 파일 | 할 일 |
|---|---|
| [`auth.service.spec.ts`](../../../be/src/modules/auth/auth.service.spec.ts) | `isAvailable` → `checkAvailability`. 기대값을 `toBe(true/false)` 에서 객체로 바꾼다. 금지어 4건이 사유까지 맞는지 본다 (`admin09`·`관리자` → `IMPERSONATION`, `tlqkf`·`씨발` → `PROFANITY`), 중복 건은 `DUPLICATED` |
| [`restricted-name.spec.ts`](../../../be/src/common/moderation/restricted-name.spec.ts) | `isNameAllowed` `describe` 블록 삭제 |
| [`restricted-name.e2e-spec.ts`](../../../be/test/restricted-name.e2e-spec.ts) §A | `toEqual({ available: false })` 가 **지금 그대로면 깨진다.** 사유를 포함한 기대값으로 고치고, 주석의 *"이유를 실으려면 FE 와 짝으로 가야 한다"* 를 지운다 |

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 사유가 갈린다 | `pnpm test` — `auth.service.spec.ts` 가 금지어 2종·중복·통과 네 갈래를 사유까지 고정 |
| 2. 실제 HTTP 응답 | `pnpm test` e2e `restricted-name.e2e-spec.ts` §A (DB 필요). `admin09`→`IMPERSONATION`, `tlqkf`→`PROFANITY`, 정상→`available:true, reason:null` |
| 3. 금지어가 DB 를 안 친다 | 기존 스펙의 `expect(findUnique).not.toHaveBeenCalled()` 유지 |
| 4. 중복이 `DUPLICATED` 다 | e2e 에 **이미 가입한 아이디**로 한 건 더한다 (§A 에 지금 중복 케이스가 없다) |
| 5. Swagger | 로컬 `/api-docs` 에서 `reason` enum 세 값과 고친 설명이 보이는지 |
| 6. 회귀 | `pnpm lint` · `pnpm typecheck` (MR 직전 각각 한 번) |

## 5. 하지 않을 것

- **FE 를 건드리지 않는다.** `parseAvailability` 를 고쳐 사유를 읽는 것은 [-884](https://ssafy.atlassian.net/browse/S15P21A503-884) 이고 담당이 임지영이다. BE 는 칸만 연다.
- **`@app/shared` 로 올리지 않는다.** 공유되는 것은 *도메인 상태 enum* 이다(`api_convention.md` §9). 이 값은 한 엔드포인트의 응답 칸이고, 올려도 FE 가 강제받는 것이 없다 — -861 이 금지어 목록을 안 올린 것과 같은 판단이다.
- **에러 코드를 늘리지 않는다.** 중복확인은 200 이다. 가입 경로의 `USER_NAME_NOT_ALLOWED` 한 코드 체계는 그대로 둔다.
- **판정 규칙을 손대지 않는다.** 금지어 목록·접두사 정책·오탐은 -861 의 결정이고 여기서 다시 열지 않는다.
- **`docs/ARCHITECTURE.md` 의 엔드포인트 한 줄을 고치지 않는다.** 지금 서술이 틀리지 않았고(쿼리만 적는다), 완료 기준이 Swagger 만 지목한다.
- 아이디 문자 집합 제약, FE 금칙어 목록과의 이중화 — -861 이 범위 밖으로 남긴 것들이다.

## 6. 열린 질문

없다. 완료 기준이 응답 계약을 값 단위까지 지정했고, 갈릴 수 있는 한 곳(`available: true` 일
때 `reason` 을 빼느냐 `null` 로 싣느냐)은 §3-2 에서 정했다.
