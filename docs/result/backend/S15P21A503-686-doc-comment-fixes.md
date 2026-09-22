# S15P21A503-686 — 문서·주석 정정 묶음 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-686](https://ssafy.atlassian.net/browse/S15P21A503-686) |
| 브랜치 | `docs/S15P21A503-686-doc-comment-fixes` (base `develop` = `c492739e`) |
| 계획서 | [`docs/plan/backend/S15P21A503-686-doc-comment-fixes.md`](../../plan/backend/S15P21A503-686-doc-comment-fixes.md) |
| 흡수한 티켓 | [690](https://ssafy.atlassian.net/browse/S15P21A503-690) · [615](https://ssafy.atlassian.net/browse/S15P21A503-615) |
| 가른 티켓 | [840](https://ssafy.atlassian.net/browse/S15P21A503-840) |

**한 줄 결과**: 22개 파일에서 **문자열 · 주석 · 문서만** 고쳤다. 동작은 바뀌지 않았고, 저장소의 **깨진 상대 링크가 5건에서 0건**이 됐으며 `ARCHITECTURE.md` 의 엔드포인트 표가 **실제 라우트 51개를 빠짐없이** 덮는다.

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **살아있는 문서** | `docs/plan`·`docs/result` 를 뺀 문서. 계획·결과 문서는 **그 시점의 기록**이라 나중에 사실이 달라져도 고치지 않는다 |
| **Swagger 예시** | `@ApiProperty({ example })`. 서버를 띄우면 `/api/v1/docs` 에 그대로 나가는 값이라, 틀리면 **문서가 거짓말을 한다** |
| **축약명 / 정식명** | `두산` / `두산 베어스`. [ADR-0013](../../adr/0013-team-name-notation.md) 이 *"기능은 축약명, 표시에만 정식명"* 으로 정했다 |
| **묘비(tombstone)** | 지워진 댓글을 목록에서 빼지 않고 `deleted: true` 로 남기는 것. 빼면 읽던 자리가 밀린다 |

---

## 1. 무엇을 고쳤나 — 구조

바뀐 22개 파일을 성격으로 묶으면 넷이다.

```
① 코드 안의 문서 (.ts 7개 + schema.prisma)
   Swagger 예시·설명 6개 파일 · claim-status 주석 · ERD 머리말

② 정본 문서 (docs/)
   ARCHITECTURE.md · api_convention.md · design_priority.md
   adr/README.md · adr/0014

③ 폴더 README (4개)
   루트 · be · be/src/clients · be/src/modules · packages/shared

④ 남의 파트 문서 (담당자 허락 받음) + 시점 기록 1건
   ai/README.md · fe/docs/api/betting-events-list-card-fields.md
   docs/result/.../617-supported-team.md (취소된 티켓 서술)
```

| 계획서의 절 | 상태 | 비고 |
|---|---|---|
| §1 Swagger 팀명·제목 예시 | ✅ | 제목 날짜 6곳을 **함께** 뺐다 (계획서 열린 질문 2) |
| §2 617 결과 문서의 622 | ✅ | 두 줄 |
| §3 ADR 목록의 0011 | ✅ | 0010 과 0012 사이 |
| §4 claimStatus "5종" | ✅ | 6종 |
| §5 ARCHITECTURE 표 넷 | ✅ | **숫자가 계획서와 달라졌다** — 아래 §3 |
| §6 api_convention 세 곳 | ✅ | `packages/shared/README` 표도 함께 |
| §7 폴더 README 넷 | ✅ | 빠진 다섯 모듈을 채웠다 (계획서 열린 질문 1) |
| §8 끊긴 링크·낡은 숫자 | ✅ | 5건 → 0건 |
| §9 파트 밖 두 건 | ✅ | |
| §10 ADR-0014 상태 | ✅ | `제안` → `승인` |

---

## 2. 파일별로 무엇을 왜

### ① 코드 안의 문서

**Swagger 팀명 예시 (`betting-event-detail` · `betting-events-page` · `create-betting-event` · `my-claims`)**

예시가 정식명(`'두산 베어스'`)인데 생성 워커가 내는 값은 축약명이다. 특히 `create-betting-event.request.dto.ts:51` 의 `labels: ['두산 베어스', 'LG 트윈스']` 는 **관리자에게 정식명 라벨을 권장하는 문서**였다 — 그 라벨은 온체인 메타데이터 해시의 입력이라 한 번 열리면 고칠 수 없다.

두 응답 DTO 의 `description: '표시용 라벨'` 도 함께 고쳤다. 그 값은 표시용이 아니라 **화면 구단색과 AI 의 팀 식별이 쓰는 열쇠**다.

**제목 예시의 날짜 (6곳)** — 티켓 본문에 없던 항목이다. 워커의 `buildTitle` 이 `` `${awayTeam} vs ${homeTeam}` `` 이라 날짜가 붙지 않는데([751](https://ssafy.atlassian.net/browse/S15P21A503-751)) 예시는 `'9/5 두산 vs LG'` 였다. 같은 성격이라 함께 고쳤다.

> ⚠️ **스펙 픽스처는 건드리지 않았다.** `betting-events.service.spec.ts` · `claims.service.spec.ts` 도 같은 문자열을 쓰지만 **자기 상수로 정의한 테스트 데이터**라 Swagger 예시와 무관하다. 일괄 치환이 한 번 번졌고 되돌렸다.

**`claim-status.ts:6`** — `수령 상태 5종` 인데 배열은 6개다([693](https://ssafy.atlassian.net/browse/S15P21A503-693)이 `ACCEPTED` 를 더하고 숫자를 안 고쳤다). 숫자와 함께 **어느 티켓이 더했는지**를 남겼다.

**`schema.prisma:1`** — `15테이블 + 2` → `19테이블 + 2`. `model` 21개 중 `ChainEvent`·`IndexerCursor` 가 원장이다.

### ② 정본 문서

**`ARCHITECTURE.md`**

| 무엇 | 전 | 후 |
|---|---|---|
| 엔드포인트 표 | 44 경로 | **51 경로** — 댓글 3 + NFT 5 를 더했다 |
| 이벤트 생성 | `201` | **`202`** (`@HttpCode(ACCEPTED)`). `modules/README` 와 어긋나 있었다 |
| `AI_TIMEOUT_MS` | `3000` | **`15000`**. 같은 문서 엔드포인트 표가 "15초" 라 **자기모순**이었다 |
| 프로젝션 핸들러 | "6종" | **"10종"** (`Claimed`·`Refunded`·`Withdrawn`·`CardMinted`) |
| `/users/{userId}` 하위 | "10 개" | **"15 개"** |

**`api_convention.md`**

- **§9-3** 을 *"알려진 불일치"* 에서 *"해소됐다"* 로 바꿨다. `TOKEN_EXPIRED` 를 백엔드가 **실제로 보낸다**(`auth.service.ts:413`, 스펙이 잠근다). 예고대로 `-171` 이 채운 것이라 취소선으로 원문을 남기고 근거를 적었다
- **§9 공유 목록**에 8개 모듈을 더했다. §6 이 `NFT_MINT_STATUSES` 를 공유 상수로 쓰면서 §9 목록엔 없어 **문서 안에서 어긋나 있었다**. 같은 목록을 가진 `packages/shared/README.md` 도 함께 채웠다
- **§6 상태 표**에 `KBO_GAME_STATUSES` 를 더하고, **이벤트 상태와 다른 축**이라는 경고를 붙였다
- §1 의 † 각주 "10 개" → "15 개"

**`design_priority.md`** — 1계층이 링크하던 `docs/state_machine.md` 가 **없는 파일**이었다. 노션에만 있고 저장소로 온 적이 없어서, 링크를 걷고 *"노션 문서"* 로 적은 뒤 **저장소에서 읽을 수 있는 대응물**(`statuses.ts` 의 전이 주석)을 가리켰다. 2계층의 `ADR-0001 ~ 0007` 은 번호를 고정하지 않고 `adr/README.md` 표에 위임했다(0008~0018 이 계층에서 빠져 있었다).

**`adr/README.md` · `adr/0014`** — 표에서 빠져 있던 0011 을 채우고, 구현이 끝난 0014 를 `제안` → `승인` 으로 올렸다.

### ③ 폴더 README

- **`be/src/clients/README.md`** — 포트 표에 `gpu`·`pinata` 두 경계가 없었다. NFT 흐름이 통째로 안 보였다
- **`be/src/modules/README.md`** — "구현된 모듈 목록" 이 11개 중 6개였다. `bets`·`point-transactions`·`raffle-events`·`nft`·`kbo-games` 를 **책임 한 줄 + 주요 엔드포인트** 깊이로 더했다(기존 여섯 절과 같은 깊이로 쓰면 이 티켓이 하루를 먹는다). `common/response/response.envelope.ts` 라는 **없는 경로**도 실제 두 파일로 바로잡았다
- **`be/README.md`** — 폴더 구조에 `balance`·`reorg`·`reconcile` 을 더했다. ⚠️ 셋은 README 가 없으므로 *"각 폴더에 README 가 있다"* 문장도 **다섯 개라고 명시**하도록 고쳤다
- **루트 `README.md`** — `pnpm reconcile`·`pnpm chain:deploy:amoy` 를 스크립트 표에 더했다

### ④ 남의 파트 · 시점 기록

- **`ai/README.md:57`** — *"실시간 중계 FE/BE 정식 이식은 아직 안 됨"* 이 사실과 달랐다. BE 가 네이버에서 직접 받아 정규화하고(`clients/kbo/`) FE 가 3초 폴링으로 그린다. **AI 서버가 이 경로에 관여하지 않는다**는 사실도 적었다
- **`fe/docs/api/betting-events-list-card-fields.md`** — 요청 5건이 **전부** 반영됐는데 🔴 대기 표시였다(계획서는 4건으로 봤으나 `game.stadium` 도 목록 항목에 실려 있었다). 머리말에 반영 표를 붙이고 본문은 당시 기록으로 보존했다
- **`docs/result/.../617-supported-team.md`** — 두 줄에서 622 를 뺐다. **시점 기록을 고치는 유일한 예외**이고, 근거는 622 가 *취소*돼 사실 자체가 뒤집혔기 때문이다

---

## 3. 계획서와 달라진 것

🔴 **NFT 엔드포인트는 6개가 아니라 5개였다.** 감사 때 쓴 라우트 추출기가 **주석 안의 `@Get(':mintId')`** 를 라우트로 셌다. 구현 중에 발견해 주석을 걷어내고 다시 세었고, 그 결과 두 숫자가 바뀌었다.

| | 계획서 | 실제 |
|---|---|---|
| 전체 라우트 | 55 | **54** (경로 기준 51) |
| `/users/{userId}` 하위 | 16 | **15** |
| ARCHITECTURE 표에 없던 경로 | 8 | **7 경로 / 8 라우트** |

840 티켓 본문의 같은 숫자도 고쳐 두었다.

---

## 4. 검증

| 무엇 | 명령 | 결과 |
|---|---|---|
| Swagger 예시 잔존 | `grep -rn "베어스\|트윈스\|9/5 두산" be/src/modules --include="*.dto.ts"` | **0건** |
| 엔드포인트 표 누락 | 컨트롤러(주석 제거) 51경로 ↔ 표 대조 | **차집합 0** |
| 깨진 상대 링크 | 살아있는 문서 86건의 상대 링크 전수 | **5건 → 0건** |
| modules README 라우트 | `pnpm --filter be exec jest src/modules/readme-routes.spec.ts` | **2 passed** |
| 린트 | `pnpm lint` | Done (prettier 오류 1건을 잡아 고친 뒤 통과) |
| 타입 | `pnpm typecheck` | Done |

> **테스트를 왜 돌렸나** — 문서만 바뀐 티켓이 아니다. `.ts` 7개와 `schema.prisma` 가 바뀌었고,
> `readme-routes.spec.ts` 는 이번에 고친 `modules/README` 를 **직접 지키는 스펙**이다.
> 실제로 `pnpm lint` 가 `my-claims.response.dto.ts` 의 줄바꿈 오류를 잡았다.
> `pnpm test` 전체는 돌리지 않았다 — 바뀐 `.ts` 는 전부 Swagger 데코레이터의 `example`·`description` 과 주석이고, 같은 문자열을 쓰는 스펙은 **자기 상수로 정의한 픽스처**임을 확인했다.

---

## 5. 남은 것 · 위험

- 🔴 **`infra/PROD-SETUP.md` §1-4 는 고치지 않았다.** *"prod 는 dev 와 같은 Amoy 배포를 공유한다"* 며 개인키 두 개를 dev 에서 복사하라고 하는데, [704](https://ssafy.atlassian.net/browse/S15P21A503-704)가 dev·prod 를 **다른 컨트랙트로 갈라** 배포했다. 따라 하면 prod 가 `NotAdmin` 으로 되돌린다 — 840 성격이라 **840 본문 9번으로 옮겼다.** 이 티켓에서는 같은 파일의 배포 산출물 **경로만**(`80002.json` → `80002.prod.json`) 고쳤고, 그래서 지금 그 문서는 §1-4 와 나머지가 **눈에 보이게 모순**이다
- ⚠️ **`ARCHITECTURE.md` 의 env 표는 여전히 22개다**(실제 70여 개). 틀린 값(`AI_TIMEOUT_MS`)만 고쳤다 — 전부 옮기면 `env.schema.ts` 와 두 벌이 되어 다음에 또 어긋난다. `rpc` 필수인 `CHAIN_PLAYER_CARD_ADDRESS` 가 표에 없는 것은 **840 의 5번**이다
- ⚠️ **`modules/README` 의 새 다섯 절은 기존 여섯 절보다 얕다.** 의도한 것이고, 깊이를 맞추려면 별도 티켓이 필요하다
- ⚠️ **`be/src/{balance,reorg,reconcile}` 에는 README 가 없다.** 없다는 사실을 `be/README.md` 에 명시하는 데서 멈췄다 — 만드는 것은 이 티켓 범위가 아니다
- **FE `fe/src/features/claims/model/types.ts` 의 "5종" 은 그대로다.** 남의 **소스** 파일이라 건드리지 않았다(§9 의 둘은 문서다)
