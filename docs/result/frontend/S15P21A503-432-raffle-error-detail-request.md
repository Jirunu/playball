# S15P21A503-432 — 응모 오류 응답 원인 구분 요청 문서화 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-432](https://ssafy.atlassian.net/browse/S15P21A503-432) |
| 유형 · 우선순위 · SP | 작업 · Medium · **1** |
| 상위 에픽 | [S15P21A503-101](https://ssafy.atlassian.net/browse/S15P21A503-101) `[DEV] 2.3 사용자가 이벤트에 마일리지 투입한다.` |
| 담당 · 상태 | 이현우 · `진행 중` (머지 후 `완료`) |
| 브랜치 | `docs/S15P21A503-432-raffle-error-detail-request` (`origin/develop` `626546d` 기준) |
| 관련 | `relates to` [S15P21A503-379](https://ssafy.atlassian.net/browse/S15P21A503-379) · [S15P21A503-382](https://ssafy.atlassian.net/browse/S15P21A503-382) |

**한 줄 결과** — 응모 구현 중 발견한 **오류 응답의 정보 부족** 두 건을 BE 요청 문서로 남겼다.
코드 변경은 없다.

---

## 1. 왜 문서인가 — 이미 우회하고 있고, 그 우회를 기록해 둬야 한다

두 건 모두 **화면이 이미 우회로 동작하고 있다.** 급한 결함이 아니라 *"BE 가 조금만 더 주면
프론트의 우회가 사라지는"* 사항이라, 코드를 고치는 대신 요청을 남겼다.

`fe/docs/api/` 는 이 저장소가 **FE→BE 요청에 쓰는 자리**다 (기존 6건). 그 형식을 따랐다.

---

## 2. 남긴 문서 둘

### 2-1. `fe/docs/api/raffle-entry-conflict-codes.md`

**응모 투입 409 의 네 원인이 전부 `CONFLICT` 하나로 온다.**

| 원인 | 코드 | 메시지 |
|---|---|---|
| 추첨 완료 · 시작 전 · 마감 · 멱등키 충돌 | 전부 `CONFLICT` | 넷 다 다름 |

구분 신호가 `message` 문자열뿐인데, **문자열로 가르면 BE 가 문구를 다듬는 순간 프론트
분기가 조용히 깨진다.** 그래서 `-379` 는 **이벤트를 다시 읽어 단계로 역추정**하는 우회를
썼다 — 단계가 여전히 `OPEN` 이면 남은 원인이 멱등키 충돌뿐이라는 소거법이다.

**대가**: 409 마다 조회가 한 번 더 나가고, 재조회 사이에 상태가 또 바뀌면 *읽은 시점의
사실*을 말하게 된다.

문서에 원인별 코드 분리를 제안하되 **이름은 BE 가 정하도록** 열어 두었다.

### 2-2. `fe/docs/api/raffle-create-validation-details.md`

**등록 400 에 어느 필드가 문제인지가 없다.**

`-382` 의 완료 기준 *"서버 검증 실패가 **필드 단위로** 안내된다"* 를 **채우지 못한 직접적인
이유**다. 화면은 지금 이렇게 말한다:

> 어떤 입력이 문제인지는 서버가 알려주지 않았습니다. 위 입력을 다시 확인해 주세요.

폼이 카드 두 장에 여덟 칸이라, 관리자가 어디를 고쳐야 하는지 직접 찾아야 한다.

`error.details` 에 `{ field, message }` 목록을 제안했다. `class-validator` 가 이미 필드별
사유를 만들고 있어 **예외 필터에서 봉투로 옮기는 정도**로 될 것으로 보인다.

---

## 3. 두 문서가 공통으로 지킨 것

- **프론트가 배포 순서에 묶이지 않는다.** 코드가 안 갈라져도, `details` 가 없어도 지금
  동작이 유지된다 — BE 가 언제 붙이든 프론트가 기다릴 필요가 없다
- **모르는 값이 와도 화면이 안 깨진다.** 새 코드·새 필드는 무시하고 기존 경로로 떨어진다
- **이름·형식은 BE 가 정한다.** 프론트가 맞춘다는 것을 명시했다 —
  `user-withdrawable-balance.md` 가 쓴 방식과 같다

---

## 4. 검증

문서만 바뀐 티켓이라 **린트·타입체크·빌드 대상이 아니다.** 대신 문서에 적은 사실을 코드로
확인했다.

| 확인 | 결과 |
|---|---|
| 409 네 곳이 전부 `ERROR_CODES.CONFLICT` 인가 | ✅ `raffle-entries.service.ts:284` `assertOpen` · `:337` 멱등키 |
| 관리자 등록 경로 | ✅ `@Controller('admin/raffle-events')` + `@Post()` |
| `forbidNonWhitelisted` 위치 | ✅ `be/src/bootstrap.ts:36` |

> 처음에 `bootstrap.ts:35` · 멱등키 `:493` 으로 적었다가 실제 줄과 달라 고쳤다. **BE 담당자가
> 그 줄을 열어 볼 문서라 번호가 틀리면 안 된다.**

---

## 5. 남은 것

- **두 문서 모두 BE 의 판단을 기다린다.** 채택되면 프론트 쪽 변경은 각각 한 파일이다 —
  `lib/entryBlock.ts` 매핑, `AdminRaffleCreate.tsx` 매핑
- **같은 문제가 다른 자리에도 있다.** 관리자 추첨 실행(`POST .../draw`)의 409 도 원인이
  둘인데 지금은 서버 문구를 그대로 보여준다. 첫 문서에 함께 적어 두었다
- **오류 봉투 형식이 정해지면** `docs/api_convention.md` 에 반영하는 것이 좋겠다. 예측 이벤트
  등록 화면도 같은 형식을 쓸 수 있다

---

## 6. 바뀐 파일

```
fe/docs/api/raffle-entry-conflict-codes.md        | 신규
fe/docs/api/raffle-create-validation-details.md   | 신규
docs/result/frontend/S15P21A503-432-…             | 신규
```

**코드 변경 없음.**


---

## 정정 — 요청 두 건 중 하나를 철회한다 (2026-09-10, 전수 감사 `S15P21A503-433`)

이 문서를 쓴 뒤 프런트엔드 전수 감사를 하면서 백엔드를 직접 읽었고, **요청 하나가 틀렸다는 것을 확인했다.**
MR 을 만들기 전이라 여기서 걷어낸다.

### ❌ 철회 — `fe/docs/api/raffle-create-validation-details.md` (파일 삭제)

이 문서는 *"400 응답에 `error.details` 를 달아 필드를 지목할 수 있게 해 달라"* 고 요청했다.
**백엔드가 이미 주고 있다.** 요청한 것이 없어서가 아니라 **FE 가 받아 놓고 쓰지 않고 있었다.**

| 위치 | 확인한 것 |
|---|---|
| `be/src/bootstrap.ts:38-46` | 전역 `ValidationPipe.exceptionFactory` 가 `{ field, reasons }` 배열을 `AppException` 에 싣는다 |
| `be/src/modules/raffle-events/raffle-events.service.ts:464-487` | `assertConsistent` 도 같은 모양으로 `details` 를 만든다 |
| `be/src/common/filters/all-exceptions.filter.ts:80` | 표준 봉투에 그대로 나간다 — `{ success: false, error: { code, message, details, requestId } }` |
| `fe/src/app/api/client.ts:126` | **FE 도 이미 꺼내고 있다** — `details: payload.error.details` |

실제 차이는 필드 이름 하나뿐이었다 — 이 문서가 요청한 `message: string` vs 실제 `reasons: string[]`.
**백엔드에 요청할 일이 아니라 FE 가 `reasons[0]` 을 읽으면 되는 일이다.**

→ 이것은 **FE 쪽 미구현**으로 재분류했다. 감사 계획서 §4-1 의 🟡 목록에
*"응모 등록 폼이 서버가 준 `error.details` 를 버린다"* 로 올려 뒀다.

**왜 틀렸나** — 이 문서를 쓸 때 `raffle-events.controller.ts` 의 DTO 와 Swagger 서술만 보고
"필드 단위 정보가 없다" 고 결론지었다. **전역 `ValidationPipe` 설정과 예외 필터를 읽지 않았다.**
응답 봉투를 만드는 자리는 컨트롤러가 아니라 필터였다.

### ✅ 유지 — `fe/docs/api/raffle-entry-conflict-codes.md`

이쪽은 감사에서 다시 확인했고 **요청이 정당하다.** 409 다섯 갈래가 전부 `ERROR_CODES.CONFLICT` 이고
`details` 도 없어, 한국어 `message` 문자열을 비교하는 것 말고는 원인을 가릴 방법이 없다.

| `raffle-entries.service.ts` | 원인 | code | details |
|---|---|---|---|
| `:226` | 동시 요청(P2002) | `CONFLICT` | 없음 |
| `:287` | 추첨 종료 | `CONFLICT` | 없음 |
| `:295` | 아직 시작 전 | `CONFLICT` | 없음 |
| `:303` | 마감됨 | `CONFLICT` | 없음 |
| `:335` | 멱등키 재사용 | `CONFLICT` | 없음 |
