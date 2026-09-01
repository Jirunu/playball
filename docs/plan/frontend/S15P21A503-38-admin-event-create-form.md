# [S15P21A503-38] 이벤트 생성 폼과 입력값 검증 작업 계획

- **티켓**: [S15P21A503-38](https://ssafy.atlassian.net/browse/S15P21A503-38) — `[FE] 이벤트 생성 폼 화면 구현`
- **브랜치**: `feature/S15P21A503-38-admin-event-create-form`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.`
- **구현하는 슬라이스**: [S15P21A503-6](https://ssafy.atlassian.net/browse/S15P21A503-6) `Slice 1.1.1 최소 정보로 이벤트를 생성한다`
- **흡수한 티켓**: [S15P21A503-39](https://ssafy.atlassian.net/browse/S15P21A503-39) 이벤트 생성 필수 입력값 검증

**완료 기준**

1. 정의되지 않은 필드가 요청 바디에 들어가지 않는다
2. 생성 성공 시 `txHash` 와 반영 대기 안내가 보인다
3. 생성 직후 목록에 없어도 실패로 처리하지 않는다
4. 검증 실패 시 첫 오류 필드로 초점이 이동한다
5. `AdminEventCreate.tsx` 는 목업인지 실제 API 인지 알지 못한다

---

## 1. 왜 이 작업이 필요한가

**Slice 1-1(이벤트 생성)이 실제로는 미완성이다.**

이 티켓과 `-39` 는 Jira 만 `완료` 로 닫혀 있었고 코드는 `develop` 에 들어간 적이 없다.
`develop` 의 `AdminEventCreate.tsx` 는 골격 17줄뿐이다.

옛 브랜치 `feat/S15P21A503-38-admin-event-form`(`ed9976d`)에 폼 298줄이 있지만
**되살리지 않는다.**

- `develop` 보다 101커밋 뒤처졌다
- 그 사이 `-57` 이 폴더 구조를 `features/` 로 바꿨다
- **백엔드 계약이 확정되면서 요청 바디가 통째로 바뀌었다** (필드 6개 이름 변경 · 3개 삭제 ·
  1개 추가 · 응답 형태 변경)

내용만 옮겨 `develop` 위에 다시 쓴다.

## 2. 현재 상태

### 있는 것

| 위치 | 내용 |
|---|---|
| `components/AdminEventCreate.tsx` | 골격 17줄. 목록으로 가는 링크와 안내 문구뿐 |
| `components/AdminEventList.tsx` | 목록 화면 (`-57`). 어댑터 · 매퍼 패턴의 기준 |
| `api/adminPredictionEventsApi.ts` | `getAll` 과 응답 파서. `create` 는 없다 |
| `adapters/` | 포트 인터페이스 · http · mock · env 스위치 |
| `features/auth/components/SignupInformationStep.tsx` | **폼 검증 패턴의 기준** (`-117`) |

`-117` 의 가입 폼이 이미 검증 · 중복 제출 방어 · 오류 필드 초점 이동을 갖췄다.
같은 방식을 쓴다.

### 없는 것

- 생성 폼 · 검증 · 요청 매퍼 · 응답 파서 · 어댑터의 `create`
- 완료 화면 (반영 대기 안내)

## 3. 백엔드 확정본

### 요청

```
POST /api/v1/admin/prediction-events
{ title, category, labels[], startsAt, closesAt, minBet, maxBet }
```

🔴 **정의되지 않은 필드를 넣으면 무시되는 게 아니라 400 으로 거절된다.**

옛 폼에서 달라지는 것.

| 옛 필드 | 지금 |
|---|---|
| `sportsTag` | → `category` |
| `closeTime` | → `closesAt` |
| `eventDate` (`"YYYY-MM-DD"`) | → **`startsAt`** — 날짜만 받던 것을 **시각까지** 받는다 |
| `minBetAmount` · `maxBetAmount` | → `minBet` · `maxBet` |
| `teamA` · `teamB` | **서버로 보내지 않는다.** 선택지 자동 채움용이라 프론트 안에서만 쓴다 |
| `defaultBetAmount` | **삭제.** 백엔드에 컬럼이 없다. 베팅 화면 기본값은 `minBet` 을 쓰면 되고 그 값은 반드시 유효하다 |
| — | `description` 을 백엔드가 선택 필드로 받지만 **이번에는 넣지 않는다** (7-2 참고) |

⚠️ **`startsAt` 은 생성 후 변경할 수 없다.** 메타데이터 해시에 들어가서 바꾸면 검증에 걸린다.
폼에서 한 번에 정확히 받아야 한다.

⚠️ **`startsAt`(경기 시작)은 `closesAt`(참가 마감)보다 뒤다.** 베팅은 경기 시작 전에 마감된다.
옛 폼의 이해와 순서가 반대다.

### 응답 — `predictionEventId` 가 없다

```
{ chainId, txHash, nonce }
```

백엔드가 체인에 트랜잭션만 던지고 결과를 기다리지 않는다. 기다리면 관리자가 최대 1분씩
멈춰 있게 된다.

**프론트는 트랜잭션을 직접 보내지 않는다.** 지갑 서명도 필요 없다. `POST` 한 번이면 끝이고
백엔드가 관리자 키로 대신 보낸다.

## 4. 무엇을 할 것인가

### 4-1. `model/types.ts` [수정]

- `CreatePredictionEventRequest` 를 확정본으로 교체
- `CreatePredictionEventResponse` → `{ chainId: number; txHash: string; nonce: string }`
- `SPORTS_TAGS` → `EVENT_CATEGORIES` (아래 7-1 참고)
- `PredictionEventForm` — 화면 입력 원본값. 서버로 안 보내는 `teamA` · `teamB` 도 여기 있다

### 4-2. `api/adminPredictionEventsApi.ts` [수정]

- `createPredictionEvent(request)` 추가
- `toCreateRequest(form)` — 폼 원본값 → 요청 바디 매퍼.
  **`teamA` · `teamB` 는 여기서 떨어져 나간다**
- `parseCreateResult(value)` — 응답 런타임 검증

**시각 조립은 문자열로 한다.**

`date` 값과 `time` 값을 이어 붙이고 `+09:00` 을 직접 붙인다.
`Date` 를 거쳐 `toISOString()` 하면 UTC 를 뱉어 브라우저 타임존에 따라 값이 흔들린다.

### 4-3. `adapters/` [수정 3파일]

- 포트에 `create(request)` 추가
- `httpPredictionEventsAdapter` — API 호출
- `mockPredictionEventsAdapter` — 가짜 `txHash` 반환. **같은 매퍼·파서를 거친다**

목업의 실패 경로(제목이 `"ERROR"` 로 시작하면 `INVALID_REQUEST`)는 옛 브랜치에 있던
장치인데 유용해서 그대로 둔다. 연동 시점에 지울 임시 코드라고 주석을 남긴다.

### 4-4. `components/AdminEventCreate.tsx` [교체]

| 항목 | 컨트롤 | 서버 전송 |
|---|---|---|
| 제목 | text | ✅ `title` |
| 카테고리 | select (옵션 `KBO` 하나) | ✅ `category` |
| 팀 A · 팀 B | text 2개 | ❌ 선택지 자동 채움용 |
| 선택지 2개 | text 2개 | ✅ `labels[]` |
| **경기 시작 시각** | date + time | ✅ `startsAt` |
| 참가 마감 시각 | date + time | ✅ `closesAt` |
| 최소 · 최대 금액 | text 2개 | ✅ `minBet` · `maxBet` (문자열) |

팀 명을 입력하면 선택지 2칸에 `"A 승"` · `"B 승"` 을 채운다. **직접 고친 칸은 덮어쓰지 않는다.**

금액은 `number` 로 다루지 않는다. 입력 · 상태 · 전송 전부 문자열이다.

### 4-5. 검증 (`-39` 흡수분)

`SignupInformationStep` 과 같은 방식 — 순수 함수로 검증하고, 실패하면 첫 오류 필드로
초점을 옮긴다.

- 필수: `title` · `category` · 선택지 2개 · `startsAt` · `closesAt` · `minBet` · `maxBet`
- **`closesAt` 이 `startsAt` 보다 앞이어야 한다**
- `minBet` ≤ `maxBet`, 둘 다 양의 정수 문자열
- 제출 핸들러는 진입 시 처리 상태를 한 번 더 확인한다 (연속 클릭 방어)
- 생성 요청은 `AbortSignal` 을 받지 않는다. `POST` 를 끊어도 서버 생성이 취소되지 않아,
  실제로 만들어진 이벤트를 사용자에게 못 알려주는 상태가 된다

### 4-6. 완료 화면 — 목록으로 보내지 않는다

목록 반영까지 로컬은 수 초, 테스트넷은 최소 1분이다. 생성 직후 목록으로 보내면
**방금 만든 것이 안 보여 실패로 오해한다.**

완료 화면에 이것을 보여준다.

- `txHash` (반영을 추적할 유일한 단서)
- "목록에 반영되기까지 시간이 걸립니다" 안내
- `목록으로 가기` 버튼

**폴링하지 않는다.** 응답에 `eventId` 가 없어 목록을 폴링해도 방금 만든 것이 어느 줄인지
특정할 수 없다. 제목으로 맞추면 동명 이벤트에서 깨진다.
대기 상태를 제대로 보여주는 화면은 [`-235`](https://ssafy.atlassian.net/browse/S15P21A503-235)
가 별도로 다룬다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 빈 폼 제출 | 필수 항목 오류가 뜨고 첫 오류 필드로 초점이 간다 |
| 2. 마감이 경기 시작보다 뒤 | 오류가 뜬다 |
| 3. 최소 > 최대 금액 | 오류가 뜬다 |
| 4. 팀 명 입력 | 선택지가 `"A 승"` · `"B 승"` 으로 채워진다 |
| 5. 선택지를 직접 고친 뒤 팀 명 변경 | 고친 칸이 덮어써지지 않는다 |
| 6. 정상 제출 | 완료 화면에 `txHash` 와 반영 대기 안내가 뜬다 |
| 7. 제목을 `ERROR...` 로 제출 | 오류 문구가 뜨고 **입력값이 유지된다** |
| 8. 제출 중 연속 클릭 | 요청이 한 번만 나간다 |
| 9. 요청 바디 확인 | `teamA` · `teamB` · `defaultBetAmount` 가 **없다** |
| 10. 시각 값 확인 | `+09:00` 이 붙고 브라우저 타임존을 바꿔도 값이 흔들리지 않는다 |
| 11. 375px | 폼이 깨지지 않는다 |
| 12. 정적 검사 | `typecheck` · `lint` · `fe:build` |

**9번과 10번이 이 티켓의 핵심이다.** 9번은 400 거절을, 10번은 조용히 틀리는 시각을 막는다.

## 6. 하지 않을 것

- **`prediction-events` → `betting-events` 리네이밍** — [`-233`](https://ssafy.atlassian.net/browse/S15P21A503-233) 범위다.
  이 티켓은 옛 이름 그대로 쓴다. 두 티켓이 같은 파일을 건드리므로 순서대로 처리한다
- **대기 중인 건 확인 화면** — [`-235`](https://ssafy.atlassian.net/browse/S15P21A503-235)
- **목록 조회 계약 수정** — `-233`. 이 티켓은 생성 경로만 건드린다
- 선택지 3개 이상 · 동적 추가 · 삭제
- 대표 이미지 · 토큰 주소
- 생성 후 수정 · 삭제
- 권한 판정 — `AdminRouteGuard` 의 임시 플래그를 그대로 둔다

## 7. 논의해서 정한 것

### 7-1. `category` 는 `'KBO'` 고정

**백엔드가 값 집합을 정한 적이 없다.** 확인한 결과는 이렇다.

| 확인한 곳 | 결과 |
|---|---|
| Prisma 스키마 | `category String @db.VarChar(50)` — 필수, 50자 제한. 그게 전부 |
| enum · CHECK 제약 | 없음. 어떤 문자열이든 들어간다 |
| BE 소스 | `category` 를 다루는 코드가 하나도 없다 (API 미구현) |
| `@app/shared` | 관련 상수 없음 (상태값·거절 사유는 공유하는데 category 는 안 함) |
| 문서 | 규정 없음. `-156` 시드 계획서에 `category='KBO'` 한 줄뿐 |
| 시드 데이터 | 베팅 이벤트 4건 전부 `'KBO'`, 제목도 전부 KBO 구단 |

즉 `'KBO'` 는 합의된 enum 이 아니라 시드 작성자가 자연스럽게 쓴 값이다. 프로젝트가
KBO 예측 플랫폼이므로 그 값을 그대로 따른다.

**옛 FE 의 `SPORTS_TAGS`(종목 5종)는 쓰지 않는다.** 백엔드가 쓰는 값과 층위가 달라,
`VarChar` 라 저장은 되지만 **오류 없이 목록 필터만 조용히 안 맞는다.**

select 자체는 남긴다 — 옵션이 하나뿐이어도 종목이 늘 때 옵션만 추가하면 되고,
관리자가 이 이벤트가 KBO 라는 것을 눈으로 확인할 수 있다.

> ⚠️ 백엔드에 알려야 한다. 값 집합이 스키마·공유 패키지·문서 어디에도 없어서,
> 나중에 백엔드가 `BASEBALL` 로 쓰기 시작하면 조용히 어긋난다. 종목이 늘어나면
> 상태값처럼 `@app/shared` 에 상수로 두는 것이 안전하다.

### 7-2. `description` 은 넣지 않는다

백엔드가 선택 필드로 받으므로 안 보내도 400 이 나지 않는다.

**Slice 1-1 이 "최소 정보(제목 + 선택지 2개 + 마감 시각)"라고 못박았고**, `description` 을
보여줄 화면도 아직 정해지지 않았다. 목록 카드에 넣을지 상세에 넣을지 논의된 적이 없다.

"메타데이터 해시에 들어가서 나중에 못 채운다"는 점 때문에 처음에는 넣는 쪽을 권했으나,
**지금 만드는 이벤트는 전부 테스트 데이터라 다시 만들면 그만이다.** 쓸 데가 정해지는
시점에 넣는다.

## 8. 열린 질문

없다. 7번의 두 항목이 논의 대상이었고 결정했다.
