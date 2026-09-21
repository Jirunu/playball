# S15P21A503-759 — NFT 이미지 생성 결과 수신 워커

| | |
|---|---|
| 티켓 | [S15P21A503-759](https://ssafy.atlassian.net/browse/S15P21A503-759) · **[BE] NFT 이미지 생성 결과 수신 워커 구현** |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) · [DEV-블록체인] 카드 NFT 발행 |
| 브랜치 | `feature/S15P21A503-759-nft-image-generation-worker` (`develop` `9bcda189` 기준) |
| 담당 | 이정태 |
| 근거 | [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) · [`ai_api_contract.md`](../../ai_api_contract.md) §7 (-753 · -816) |

**완료 기준** (티켓 원문)

1. 계약(-753)이 정한 방식으로 결과를 가져와 `generatedImage` 에 저장하고 `DECIDING` 으로 바꾼다
2. 생성이 성공하면 원본 사진(`sourceImage`)을 그 자리에서 `NULL` 로 비운다
3. 생성 실패·타임아웃을 상태에 남기고 재시도 여부를 정한다
4. 한 번 처리한 행을 다시 처리하지 않는다 (멱등)

---

## 0. 계획 변경 이력

이 계획서는 착수 뒤 **두 번** 바뀌었다. 최종 설계는 §3 이고, 여기서는 무엇이 왜 바뀌었는지만 적는다.

### 1차 (2026-09-21) — `team_key` 추가

[-816](https://ssafy.atlassian.net/browse/S15P21A503-816) 이 `POST /nft/generate` 요청에
`team_key` 를 더했다. GPU 가 **어느 구단 유니폼을 입힐지** 알아야 해서다. 값은
`users.supportedTeam` 이고 `KBO_TEAMS` 코드와 형식이 같아 변환표가 없다.

### 2차 (2026-09-21) — 🔴 원본 사진을 DB 에 저장하지 않는다

**초안은 -758 구조를 그대로 물려받아** 사진을 `sourceImage`(`bytea`)에 두고 워커가 꺼내
보내는 설계였다. 리뷰에서 뒤집혔다.

| | |
|---|---|
| **왜 DB 에 뒀었나** | ADR-0014 §맥락 ④ — *"생성에 수십 초가 걸려 요청 핸들러 안에서 끝낼 수 없다"* |
| **왜 틀렸나** | 그건 **생성 완료**를 기다리는 이야기다. 계약 §7-2 의 `POST /nft/generate` 는 **202 를 즉시** 돌려준다. 시작은 느리지 않다 |
| **왜 지금까지 안 바꿨나** | -758 이 *"`job_id` 를 담을 칸이 없어서 여기서 GPU 를 불러 봐야 되짚을 방법이 없다"* 고 미뤄 뒀다. **그 칸을 이 티켓이 만든다** — 막던 이유가 사라졌다 |

**바뀐 것**

```text
초안:  FE ─5MB─▶ BE ─▶ DB(bytea) ─▶ [워커 시작 패스] ─▶ GPU
최종:  FE ─5MB─▶ BE ─────────────────────────────────▶ GPU (202, job_id)
                     └─▶ DB 에는 job_id 만
```

- 얼굴 사진이 **Postgres 에 들어가지 않는다.** 파기 로직·"실패해도 비운다" 논쟁이 사라진다
- 워커에서 **시작 패스가 없어진다.** 조회 + 고아 정리만 남는다
- ⚠️ **대가:** 일시적 GPU 장애의 자동 재시도가 없다. 사용자가 사진을 다시 올린다

**Redis 같은 임시 저장소는 두지 않는다.** 저장소에 Redis 가 **아예 없고**(`infra/` compose
8개·`package.json` 전부 0건), 재업로드가 두 번 탭이라 새 의존성이 값을 못 한다(CLAUDE.md §3).

> 🔴 **완료 기준 2 의 해석이 바뀐다.** *"성공하면 `sourceImage` 를 NULL 로 비운다"* 는
> **구조가 대신 지킨다** — 비울 칸 자체가 없다. 티켓 문구보다 강한 보장이다.

---

## 1. 왜 이 작업이 필요한가

**지금 업로드한 사진은 아무 데도 가지 않는다.** -758 이 만든 업로드 API 는 행 하나를
`GENERATING` 으로 만들고 끝난다. GPU 에 요청을 보내는 코드도, 결과를 받아 `DECIDING` 으로
옮기는 코드도 없다.

| | |
|---|---|
| **사용자가 영원히 기다린다** | 화면은 `GET status` 로 `DECIDING` 을 기다리는데 그 전이를 아무도 일으키지 않는다. **업로드 화면(-766)이 이미 머지돼 있어** 지금 실제로 멈춰 있는 경로다 |
| 🔴 **얼굴 사진이 DB 에 무기한 남는다** | 만료 배치는 **`DECIDING` 만** 건드린다. `GENERATING` 행은 30분이 지나도 그대로다 |
| 🔴 **그 사용자는 두 번 다시 업로드하지 못한다** | `nft_mints_user_active_unique` 가 `GENERATING` 을 조건에 넣고 있다. 즉 이 API 는 지금 **사용자당 사실상 한 번**이다 |

### 왜 폴링인가

**EC2 는 80·443 인바운드가 막혀 있어 GPU 가 우리를 부를 수 없다** (ADR-0014 §맥락 ④).
계약 §7-1 이 *"시작 요청 → 즉시 `job_id` → BE 가 주기 조회"* 로 정했고, 호출은 **BE → GPU
한 방향**으로만 나간다.

### ⚠️ -753 의 Jira 상태가 저장소와 어긋나 있다

계약은 저장소에 있고 -816 이 갱신까지 했는데 Jira 상 -753 은 아직 `해야 할 일` 이다.
CLAUDE.md §3 에 따라 저장소를 정본으로 본다. 티켓 상태는 담당자(박진우)가 옮겨야 한다.

---

## 2. 현재 상태

### 있는 것

| | 어디 |
|---|---|
| `nft_mints` · `GENERATING` 행을 만드는 업로드 API | `be/src/modules/nft/nft-mints.service.ts` |
| 상태값 정본 `NFT_MINT_STATUSES` | `packages/shared/src/nft-mint.ts` |
| 구단 코드 정본 `KBO_TEAMS` (10개) | `packages/shared/src/teams.ts` |
| GPU ↔ BE 계약 | `docs/ai_api_contract.md` §7 |
| 워커·스케줄러 관례 3벌 | `nft-chain-send.*` · `nft-expiry.*` · `nft-refund.*` |
| 외부 클라이언트 포트·어댑터 관례 | `be/src/clients/pinata/` (가장 가까운 본보기) |

### 🔴 `supportedTeam` 에 대해 알아야 할 것

| | |
|---|---|
| **NULL 일 수 있다** | 미선택이 정상값이다. 기본값도 백필도 없다 (`schema.prisma:75-76`) |
| **DB 가 값을 검사하지 않는다** | FK 도 CHECK 도 없다. 막는 곳은 입구(DTO)뿐이다 |

> 초안은 *"`PATCH /users/me` 로 업로드 뒤 구단이 바뀌는 경합"* 을 걱정해 워커에도 검사를
> 뒀다. **2차 변경으로 그 경합이 사라졌다** — 읽는 시점과 보내는 시점이 같은 요청 안이다.

### 없는 것

| | |
|---|---|
| **GPU 클라이언트** | `be/src/clients/` 에 `chain`·`ai`·`kbo`·`pinata` 뿐. `GPU_*` env 도 없다 |
| **`job_id` 를 담을 칸** | `nft_mints` 에 없다 |
| **`GENERATING → DECIDING` 전이** | 구현된 전이 6개 중 이 하나만 비어 있다 |

---

## 3. 무엇을 할 것인가 (최종)

### 3-1. 마이그레이션

| 변경 | 왜 |
|---|---|
| **`sourceImage` 제거** | §0 2차 변경. 얼굴 사진이 Postgres 에 머무는 구간을 없앤다 |
| `gpuJobId VarChar(64)?` 추가 | 폴링의 열쇠. 결과를 되짚는 유일한 값 |
| `generationFailReason VarChar(200)?` 추가 | `status=FAILED` 만으로는 생성 실패·타임아웃·고아를 구분할 수 없다 |

**`generationStartedAt` 은 두지 않는다.** 업로드와 GPU 시작이 같은 요청 안에서 끝나 간격이
1~2초다 — 상한은 `createdAt` 으로 잰다. (초안은 워커가 나중에 맡기는 구조라 필요했다.)

**`team_key` 칸도 두지 않는다.** `users.supportedTeam` 이 정본이고, 접수가 **그 자리에서**
읽어 GPU 로 보낸다. 복사해 두면 값이 둘이 된다.

### 3-2. GPU 클라이언트 — `be/src/clients/gpu/`

`PinataModule` 과 같은 모양. 포트 + HTTP 어댑터 + 목 + `GPU_ADAPTER` 스위치.

```ts
interface GpuPort {
  startGeneration(mintId, imageDataUri, teamKey): Promise<string /* job_id */>;
  getGeneration(jobId): Promise<
    | { status: 'PENDING' }
    | { status: 'DONE'; image: string }
    | { status: 'FAILED'; error: string }
  >;
}
```

- snake_case(`mint_id`·`team_key`)는 **어댑터에서 끝낸다** (`clients/ai` 와 같은 방식)
- 🔴 **목이 반드시 필요하다.** `be/.env.test` 에 주소가 없어, 없으면 e2e·CI 부팅이 깨진다
- GET 404 → `FAILED` 로 매핑 (GPU TTL 로 job 이 사라진 경우. **계약에 없는 동작** — §5)

### 3-3. env 5개

`GPU_ADAPTER`(기본 `mock`) · `GPU_BASE_URL`(+refine) · `GPU_TIMEOUT_MS`(30000) ·
`NFT_GENERATION_POLL_MS`(5000) · `NFT_GENERATION_TIMEOUT_SECONDS`(180, **잠정**).
`be/.env.example` 에도 같은 주석을 넣는다.

### 3-4. 업로드 접수 — `nft-mints.service.ts` (구조 변경)

```text
① assertImageBytes            시그니처 검사 (-758 그대로)
② assertCanStart              이미 발행했나 · 진행 중인가 (-758 그대로)
③ requireTeamKey              구단이 없으면 422. 🔴 있으면 그 값을 돌려준다
④ INSERT (GENERATING)         🔴 부분 유니크가 1인 1발행을 여기서 잡는다
⑤ POST /nft/generate          🔴 트랜잭션 밖. 실패하면 ④ 행을 FAILED 로 닫는다
⑥ UPDATE gpuJobId             여기부터 워커가 폴링한다
```

- **④가 ⑤보다 먼저다.** 뒤집으면 동시 요청 둘이 GPU 작업을 둘 만든 뒤 하나가 막힌다
- **⑤ 실패 시 ④를 닫는 것이 중요하다.** 안 닫으면 `GENERATING` 이 유니크를 잡아
  *"다시 올려 주세요"* 라고 해 놓고 문을 잠근다
- ⑤⑥ 사이에 죽으면 **고아 행**(`gpuJobId` NULL). 워커가 정리한다

**새 에러 코드 2개**

```text
NFT_MINT_TEAM_REQUIRED       422   응원 구단 미선택 (-816)
NFT_GENERATION_UNAVAILABLE   502   GPU 가 요청을 받지 못함. 재시도 가능하지만 사용자가 다시 올려야 한다
```

### 3-5. 워커 — `nft-generation.worker.ts`

**생성을 맡기지 않는다.** 결과를 받아 오는 것과 끝나지 않은 행을 닫는 것 둘이다.

```text
runOnce(now)
 ├─ ① 조회 패스   gpuJobId ≠ NULL
 │    ├─ DONE    ─▶ generatedImage 채움 · DECIDING
 │    ├─ FAILED  ─▶ FAILED · 사유
 │    └─ PENDING ─▶ 상한(createdAt 기준) 초과면 FAILED
 │
 └─ ② 고아 정리   gpuJobId = NULL 이고 상한 초과 ─▶ FAILED (일괄 updateMany 한 문장)
```

- **멱등**: 모든 전이가 `where: { status: GENERATING }` — 저장소 관례인 낙관적 잠금
- 🔴 **`select` 에 `Bytes` 를 넣지 않는다** — 틱마다 이미지 × 배치가 올라온다
- 🔴 고아 정리에 **`createdAt` 조건이 빠지면 방금 INSERT 된 행을 그 자리에서 죽인다**

**재시도 정책 (완료 기준 3)**

| 무엇 | 어떻게 | 근거 |
|---|---|---|
| GPU 가 `FAILED` | 재시도 안 함 | 계약 §7-3 |
| 상한 초과 | 재시도 안 함 | 계약 §7-4 |
| 조회 호출 실패 | 다음 틱에 다시 | 일시적일 수 있다. 상한이 끊는다 |
| 고아 행 | **되살릴 수 없음** | 사진이 없다 |

**종단이 `FAILED` 인 것이 핵심이다** — `nft_mints_user_active_unique` 조건 밖이라 이 전이가
사용자의 재업로드를 푼다.

### 3-6. 스케줄러 · 배선

`setInterval` + `isRunning` + `inFlight`(저장소 관례, `@Cron` 아님). 부팅 시 한 번 돌린다 —
재시작 중 생긴 고아 행이 그 첫 틱에 정리된다. `NftModule` 에 `GpuModule` 을 더한다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 완료 기준 1 | 유닛: `DONE` → `updateMany` 인자에 `DECIDING`·이미지. 통합: 실 DB |
| 완료 기준 2 | 🔴 **구조로 지킨다.** 유닛: `create` 의 `data` 에 바이트가 없다. 통합: `information_schema` 로 `sourceImage` 컬럼 부재 확인 |
| 완료 기준 3 | 유닛 6개(생성 실패 · 상한 초과 · **경계 179초** · 조회 실패 2종 · 형식 오류) + 고아 2개 |
| 완료 기준 4 | 유닛: 모든 `where.status === GENERATING`. 통합: 두 번째 틱이 0건 |
| `team_key` | 유닛 2개(구단 전달 · MIME) + 통합 2개 + e2e 3개 |
| 접수 순서 | 유닛: INSERT → GPU 순서 단언 |
| GPU 장애 | 유닛 2개(502 코드 · 행을 FAILED 로 닫음) |
| 모듈 경계 | `pnpm depcruise` |
| 전체 | `pnpm lint` · `pnpm typecheck` **각 한 번**, `pnpm test` |

**GPU 실서버로는 검증하지 못한다.** 목 어댑터와 통합 테스트까지가 범위다.

---

## 5. 하지 않을 것

| | 왜 |
|---|---|
| **FE 화면** | [-817](https://ssafy.atlassian.net/browse/S15P21A503-817)(이현우)로 분리. `-766` 은 이미 `완료` 라 다시 열지 않는다 |
| GPU 서버 구현 | AI 파트 |
| Redis 등 임시 저장소 | §0 2차 변경. 저장소에 없고 재업로드로 충분하다 |
| 180초 상한의 실측 조정 | 계약 §7-4 가 **잠정**이라 명시. GPU 실측 대기 |
| 생성 시도 횟수 상한 | ADR-0014 §결과가 열어 둔 결정 |
| `WorkerStatusStore` 등록 | `WorkerKey` 가 kbo 전용. 다른 NFT 워커 셋도 미등록이라 여기만 하면 어긋난다 |
| 다중 인스턴스 대응 | 저장소 전체가 단일 컨테이너 전제 |

---

## 6. 새 의존성

**없다.** `fetch` + `AbortSignal.timeout` + `zod`. 기존 어댑터 넷이 전부 이 조합이다.

---

## 7. 남은 것 · 넘길 것

| | |
|---|---|
| ✅ **GPU 실측 확보 → 동시 상한 추가** | 2026-09-21 AI 파트 확인 — **한 장당 10~18초, 순차 처리.** GPU 담당자 합의로 **동시 상한 10**(`NFT_GENERATION_MAX_INFLIGHT`)을 넣고 넘으면 429 `NFT_GENERATION_BUSY`. 짝으로 **타임아웃 180 → 240초**(`10 × 18 + 5 = 185` 에 여유). 동시 1건만 보내는 **큐 설계는 검토 후 폐기**(~400줄, 지금 규모에 과함). **TTL 정책은 여전히 미정** |
| ⚠️ **404 처리가 계약에 없다** | 즉시 `FAILED` 로 정했다. -753 담당자와 맞춰 계약 §7-3 에 한 줄 추가해야 한다 |
| ⚠️ **-753 티켓 상태** | 저장소와 어긋나 있다. 담당자가 옮겨야 한다 |
| ⚠️ **ADR-0014 개정을 팀에 공유** | 저장 계층 표의 첫 줄이 바뀌었다. `docs/adr/` 는 되돌리기 어려운 결정이라 공유가 필요하다 |
