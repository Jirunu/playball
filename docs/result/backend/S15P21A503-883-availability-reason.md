# S15P21A503-883 · 중복확인 응답에 거절 사유 추가

| | |
|---|---|
| 티켓 | [S15P21A503-883](https://ssafy.atlassian.net/browse/S15P21A503-883) · 작업 · `BE` · Medium · SP 2 |
| 브랜치 | `feature/S15P21A503-883-availability-reason` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-883-availability-reason.md`](../../plan/backend/S15P21A503-883-availability-reason.md) |
| 담당 | 조은진 |

**한 줄 결과** — `GET /auth/availability` 응답에 `reason` 칸을 열어 **중복 · 사칭어 · 욕설**
세 거절을 갈랐다. 판정은 한 줄도 새로 쓰지 않았고, [-861](https://ssafy.atlassian.net/browse/S15P21A503-861) 이 버리던 사유를 그대로 실어 보낸다.

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **중복확인** | `GET /api/v1/auth/availability?field=&value=`. 가입 화면이 입력 중에 부르는 공개 경로다 |
| **사칭어** | `admin`·`관리자` 처럼 운영 주체를 가리키는 말. **접두사 일치**라 `admin09`·`admin1` 이 전부 걸린다 |
| **욕설** | 비속어·혐오 표현. `korcen` 사전을 보정한 `containsProfanity` 가 판정한다 |
| **사유(`reason`)** | 이 티켓이 만든 칸. `DUPLICATED` · `IMPERSONATION` · `PROFANITY` 셋 중 하나, 통과면 `null` |

사칭어·욕설의 판정 규칙 자체는 [-861](https://ssafy.atlassian.net/browse/S15P21A503-861) 의 결과 문서가 정본이다. 이 문서는 **그 판정 결과를 어떻게
내보내는가**만 다룬다.

## 1. 왜 했나

[-861](https://ssafy.atlassian.net/browse/S15P21A503-861) 이 중복확인 경로에 금지어 판정을 얹으면서, 성격이 다른 세 거절이 **같은 `false` 한 칸**으로
합쳐졌다. 응답에 이유를 실을 자리가 없었다.

```
GET /auth/availability?field=loginId&value=admin09
→ { "available": false }          // "이미 사용 중이에요" 로 그려진다
```

화면은 이것을 *"누가 먼저 썼다"* 로 안내한다. 그래서 `admin09` 를 친 사용자는 `admin1` ·
`admin2` 로 숫자만 바꿔 가며 시도한다 — **사칭어는 접두사 일치라 그 방향으로는 영원히
안 뚫린다.** 막혀 있는데 왜 막혔는지도, 어디로 가야 하는지도 알 수 없는 상태였다.

-861 의 결과 문서가 이것을 후속 1순위로 남겼고, 코드 주석 세 군데가 *"이유를 실으려면 FE 와
짝으로 가야 한다"* 고 적어 두었다. 그 짝이 [-884](https://ssafy.atlassian.net/browse/S15P21A503-884) `[FE] 아이디·닉네임 거절 사유별 안내 문구` 다.

## 2. 구조

### 2-1. 새 계약

```
GET /api/v1/auth/availability?field=loginId&value=<값>
→ 200 { "success": true, "data": { "available": …, "reason": … } }
```

| 상황 | `available` | `reason` |
|---|---|---|
| 쓸 수 있다 | `true` | `null` |
| 이미 쓰는 사람이 있다 | `false` | `DUPLICATED` |
| 운영 주체 사칭어 | `false` | `IMPERSONATION` |
| 욕설 | `false` | `PROFANITY` |

**통과일 때도 `reason` 키는 실린다.** 키를 빼면 받는 쪽이 *"거절 사유가 없다"* 와 *"이 배포는
아직 사유를 안 준다"* 를 구분할 수 없다. [-884](https://ssafy.atlassian.net/browse/S15P21A503-884) 가 이 배포보다 먼저 나갈 수 있어서 그 구분이
실제로 필요하다.

### 2-2. 사유 목록이 흐르는 길

목록의 정본은 **하나**다. 판정기가 갖고 있고, 응답 DTO 가 거기에 `DUPLICATED` 하나를 더한다.

```
common/moderation/restricted-name.ts
  NAME_VIOLATIONS = ['IMPERSONATION', 'PROFANITY']   ← 정본
  NameViolation   = (typeof NAME_VIOLATIONS)[number]
        │
        ▼
modules/auth/dto/availability.response.dto.ts
  AVAILABILITY_REASONS = ['DUPLICATED', ...NAME_VIOLATIONS]
  AvailabilityReason   = (typeof AVAILABILITY_REASONS)[number]
        │
        ├─▶ reason 칸의 타입
        └─▶ Swagger 의 enum (문서가 코드에서 나온다)
```

### 2-3. 고친 파일

| 파일 | 무엇을 |
|---|---|
| [`common/moderation/restricted-name.ts`](../../../be/src/common/moderation/restricted-name.ts) | `NAME_VIOLATIONS` 배열 추가 · `NameViolation` 을 거기서 파생 · `isNameAllowed` 삭제 |
| [`auth/dto/availability.response.dto.ts`](../../../be/src/modules/auth/dto/availability.response.dto.ts) | `AVAILABILITY_REASONS` · `reason` 칸 |
| [`auth/auth.service.ts`](../../../be/src/modules/auth/auth.service.ts) | `isAvailable` → `checkAvailability`, 사유를 담아 반환 |
| [`auth/auth.controller.ts`](../../../be/src/modules/auth/auth.controller.ts) | 서비스 반환을 그대로 전달 · Swagger 를 세 사유 표로 |
| [`auth/auth.service.spec.ts`](../../../be/src/modules/auth/auth.service.spec.ts) | 기대값을 사유까지 |
| [`common/moderation/restricted-name.spec.ts`](../../../be/src/common/moderation/restricted-name.spec.ts) | `isNameAllowed` 블록 삭제 |
| [`test/restricted-name.e2e-spec.ts`](../../../be/test/restricted-name.e2e-spec.ts) | A 절이 사유를 잰다 · F 절 신설 |

## 3. 코드

### 3-1. 타입을 배열에서 파생시킨 이유

응답 DTO 는 사유 목록을 **런타임 값**으로 필요로 한다 — Swagger `enum` 에 배열을 넘겨야
문서에 세 값이 찍힌다. 그런데 타입은 컴파일하면 사라진다. 타입만 두면 DTO 에서 목록을 손으로
한 벌 더 적게 되고, 나중에 사유가 늘 때 **한쪽만 고쳐도 컴파일이 통과한다.** 그래서 배열을
정본으로 두고 타입을 뽑았다.

```ts
export const NAME_VIOLATIONS = ['IMPERSONATION', 'PROFANITY'] as const;
export type NameViolation = (typeof NAME_VIOLATIONS)[number];
```

타입이 가리키는 것은 전과 똑같다. `findNameViolation`·`MESSAGES` 등 기존 사용처는 한 줄도
바뀌지 않았다.

### 3-2. 서비스 — 버리던 값을 담아 보낸다

판정을 새로 쓰지 않았다. 원래도 `findNameViolation` 이 사유를 돌려주고 있었고,
`isNameAllowed` 가 그것을 불리언으로 납작하게 눌러 버리고 있었을 뿐이다.

```ts
async checkAvailability(field, value): Promise<AvailabilityResponseDto> {
  const violation = findNameViolation(value);
  if (violation !== null) return { available: false, reason: violation };

  const found = /* findUnique — 전과 같다 */;
  return found === null
    ? { available: true, reason: null }
    : { available: false, reason: 'DUPLICATED' };
}
```

**금지어를 DB 조회보다 먼저 본다** — 순서는 전과 같다. 어차피 거절할 값에 질의를 태울 이유가
없고, 입력할 때마다 도는 공개 경로다.

이름을 `isAvailable` 에서 `checkAvailability` 로 바꿨다. 불리언이 아닌 것을 `is-` 로 부르면
읽는 사람이 속는다.

### 3-3. 죽은 함수를 지웠다

```ts
// 지운 것
export function isNameAllowed(value: string): boolean {
  return findNameViolation(value) === null;
}
```

프로덕션 호출자가 `auth.service.ts` 한 곳뿐이었고 이 작업으로 사라졌다. 남겨 두면 *"판정
함수가 둘인데 하나는 아무도 안 부른다"* 가 된다. 이 함수에만 달려 있던 주석 — **중복확인은
로그를 남기지 않는다, 입력할 때마다 도는 경로라 소음이 된다** — 은 이제 그 자리를 이어받은
`findNameViolation` 으로 옮겼다.

### 3-4. Swagger — "합쳐진다" 를 표로 바꿨다

고치기 전 문장이 *"응답에 이유를 실을 자리가 없어 두 경우가 합쳐진다"* 였다. 지금은 자리가
있으므로 사유별 표와, **세 사유를 한 문구로 그리면 안 되는 이유**를 적었다. 화면을 만드는
사람이 이 문서만 보고 [-884](https://ssafy.atlassian.net/browse/S15P21A503-884) 를 할 수 있어야 한다.

### 3-5. e2e 에 F 절을 더했다

A 절이 금지어만 보고 있었다 — **중복 케이스가 없었다.** 사유를 가르는 것이 이 티켓인데 정작
`DUPLICATED` 가 HTTP 경계에서 확인되지 않는 상태였다.

중복을 재려면 실제로 존재하는 이름이 필요한데, E 절이 이미 하나(`admiral2026` / `병살타`)를
가입시키고 있다. 그래서 A 가 아니라 **E 뒤에 F 절**을 놓고 그 계정에 기댄다. 같은 값이
A 에서는 `available: true`, F 에서는 `DUPLICATED` 로 나오는 것이 문서처럼 읽힌다.

## 4. 검증

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest src/modules/auth/auth.service.spec.ts src/common/moderation/restricted-name.spec.ts` | ✅ 2 suites · **129 passed** |
| `pnpm --filter be run test:e2e -- restricted-name` | ✅ 1 suite · **18 passed** (A 8건 · F 2건 포함) |
| `pnpm lint` | ✅ |
| `pnpm typecheck` | ✅ |

### 4-1. Swagger 를 실제로 찍어서 확인했다

일회용 스펙으로 `SwaggerModule.createDocument` 의 결과를 덤프해 눈으로 봤다 (확인 후 삭제).

```json
"reason": {
  "enum": ["DUPLICATED", "IMPERSONATION", "PROFANITY"],
  "example": "IMPERSONATION",
  "nullable": true
}
```

`ApiOperation` 의 사유 표도 개행·표 형식 그대로 문서에 들어갔다.

### 4-2. 로컬 개발 서버(`:3000`)로 직접 불러 봤다

시드가 깔린 로컬 DB 를 상대로 네 갈래가 다 나오는지 봤다.

| 요청 | 응답 |
|---|---|
| `field=loginId&value=user01` (시드 계정) | `{ available: false, reason: "DUPLICATED" }` |
| `field=nickname&value=유저01` (시드 계정) | `{ available: false, reason: "DUPLICATED" }` |
| `field=loginId&value=admin09` | `{ available: false, reason: "IMPERSONATION" }` |
| `field=loginId&value=tlqkf` | `{ available: false, reason: "PROFANITY" }` |
| `field=loginId&value=admiral2026` | `{ available: true, reason: null }` |

`admiral`·`gmail`·`master1` 이 통과하는 것도 함께 확인했다 — 접두사 경계가 살아 있다.

### 4-3. 하지 못한 검증

**배포 환경에서는 확인하지 않았다.** 로컬(`:3000`)까지만 봤다.

## 5. 아직 안 끝난 것 / 남은 위험

### 🔴 화면은 아직 세 사유를 한 문구로 그린다

이 티켓은 **칸만 열었다.** FE 의 `parseAvailability` 는 `available` 만 읽고 `reason` 을
버린다 — 사용자가 보는 문구는 머지 직후에도 그대로 "이미 사용 중이에요" 다.
[-884](https://ssafy.atlassian.net/browse/S15P21A503-884) 가 들어와야 이 작업이 사용자에게 도달한다.

**FE 가 깨지지는 않는다.** `parseAvailability` 가 모르는 키를 무시하므로 배포 순서는 자유다.

### 완료 기준 2를 `null` 로 읽었다

*"`available: true` 면 `reason` 이 없다"* 를 **키 생략이 아니라 `null`** 로 구현했다
(§2-1 의 근거). 키가 아예 없기를 의도한 것이었다면 DTO 한 줄과 e2e 기대값을 바꾸면 된다.

### 사유가 셋보다 늘어나면

`NAME_VIOLATIONS` 에 값을 더하면 타입 · Swagger · 응답이 함께 따라온다. 다만 **화면 문구는
따라오지 않는다** — FE 가 모르는 사유를 받으면 폴백 문구를 띄우게 되므로, 사유를 늘릴 때는
FE 짝 티켓을 함께 낸다.

### 범위 밖으로 남긴 것

- `@app/shared` 로 올리지 않았다. 공유 대상은 도메인 상태 enum 이고(`api_convention.md` §9), 이 값은 한 엔드포인트의 응답 칸이다.
- 가입·내 정보 수정 경로는 그대로다. 거기는 400 `USER_NAME_NOT_ALLOWED` + 사유별 문구로 이미 갈라져 있다.
- `docs/ARCHITECTURE.md` 의 엔드포인트 한 줄은 쿼리만 적고 있어 고치지 않았다.
