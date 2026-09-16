# S15P21A503-588 결과 · 장기 잔류 조회에 인덱스 추가

| | |
|---|---|
| **티켓** | [S15P21A503-588](https://ssafy.atlassian.net/browse/S15P21A503-588) |
| **브랜치** | `feature/S15P21A503-588-stale-pending-indexes` (base `develop` = `7f1a049`) |
| **계획서** | [`docs/plan/backend/S15P21A503-588-stale-pending-indexes.md`](../../plan/backend/S15P21A503-588-stale-pending-indexes.md) |
| **한 줄 결과** | 인덱스 둘을 넣었다. **평상시에는 플래너가 쓰지도 않고**, 잔류가 쌓인 **장애 때만 12배** 빨라진다 — 그리고 그때가 이 화면을 보는 유일한 순간이다 |

---

## §0 이 조회가 무엇인가

`GET /api/v1/admin/betting-events/pending` 이 부르는 **관리자 전용** 조회다. 묻는 것은
하나다.

> **관리자가 만든 이벤트 중, 온체인 인덱서와 결합되지 못한 채 오래 남은 것이 있나?**

```sql
SELECT … FROM "pending_event_metadata" p
 WHERE p."createdAt" < $임계
   AND NOT EXISTS (SELECT 1 FROM "betting_events" b WHERE b."metadataHash" = p."metadataHash")
 ORDER BY p."createdAt" ASC
 LIMIT 101
```

**잔류 줄은 실패 신호다.** 평상시에는 0건이고, 0건이 아니게 되는 순간이 곧 사고다.
이 성질이 §3 의 결론을 전부 설명한다.

---

## §1 구조

```
be/prisma/
├── schema.prisma                                        인덱스 2개 + 주석 2블록
└── migrations/20260916000504_add_stale_pending_indexes/
    └── migration.sql
be/src/modules/betting-events/
└── betting-events.service.ts                            469 가 남긴 "아직 없다" 문단 갱신
```

```sql
CREATE INDEX "betting_events_metadataHash_idx"       ON "betting_events"("metadataHash");
CREATE INDEX "pending_event_metadata_createdAt_idx"  ON "pending_event_metadata"("createdAt");
```

**코드 동작은 바꾸지 않았다.** 바뀐 `.ts` 는 JSDoc 한 문단뿐이다.

---

## §2 왜 인덱스가 둘인가 — 역할이 다르다

| 인덱스 | 받치는 것 | 없으면 |
|---|---|---|
| `pending_event_metadata.createdAt` | `WHERE` + `ORDER BY` | 정렬 순서로 걸을 길이 없어 **`LIMIT` 이 작동하지 못한다** |
| `betting_events.metadataHash` | `NOT EXISTS` | 후보 한 줄마다 `betting_events` 를 훑는다 |

**둘이 짝이어야 한다.** 앞의 것만 있으면 순서대로 걸을 수는 있어도 각 줄의 결합 여부를
싸게 물을 수 없고, 뒤의 것만 있으면 싸게 물을 수는 있어도 어디서부터 걸을지 모른다.
§3-3 의 계획이 그 짝을 그대로 보여준다.

### 🔴 `betting_events.metadataHash` 를 `@unique` 로 하지 않았다

S15P21A503-469 의 주석이 이 선택지를 직접 언급했다 — `@unique` 를 걸면 Prisma 관계를
만들 수 있어 `$queryRaw` 를 되돌릴 수 있다.

**걸지 않았다. 인덱서를 멈출 수 있기 때문이다.**

인덱서의 `upsert` 키는 `chainEventId` 이고(`event-created.ts:113`) `metadataHash` 는 검사
없이 복사된다. 컨트랙트는 해시 유일성을 강제하지 않으므로 **같은 해시의 온체인 이벤트가
둘 생길 수 있다** — 같은 생성 트랜잭션이 다른 논스로 두 번 브로드캐스트되면 `eventId` 는
다르고 `metadataHash` 는 같다. 그때 UNIQUE 가 있으면 **인덱서 트랜잭션이 롤백되고 커서가
선다.** 이벤트 생성만이 아니라 충전 확정·베팅 확정·정산·수령이 전부 멈춘다.

`point_transactions` 의 `@@unique([userId, nonce])`(S15P21A503-446)와 **판단이 갈리는
지점**이다.

| | `point_transactions` 논스 | `betting_events` 해시 |
|---|---|---|
| 중복이 생기면 | **이중 지급** — 데이터가 망가진다 | 이벤트가 둘 — 망가지지 않는다 |
| 그래서 | 멈추는 쪽이 안전하다 → UNIQUE | 멈출 이유가 없다 → 일반 인덱스 |

관리자 API 로 들어오는 중복은 `pending_event_metadata.metadataHash` 의 `@unique` 가 이미
막는다(`P2002` → 409 `EVENT_METADATA_DUPLICATED`).

### 티켓의 두 컬럼 이름이 헷갈린다

두 표에 같은 이름의 컬럼이 있다. **`pending_event_metadata.metadataHash` 에는 이미 인덱스가
있었다**(`@unique`, `schema.prisma:230`). 없던 것은 `betting_events` 쪽이다. 티켓은 정확히
적었지만, *"metadataHash 에 인덱스가 없다"* 만 기억하면 틀리기 쉬워 적어 둔다.

---

## §3 실측 — 5만 행, 세 분포

### 3-1. 방법

S15P21A503-468 과 같다. 전/후를 **같은 데이터**에서 쟀다 — 트랜잭션 안에서 인덱스 둘을
`DROP` 하고 측정한 뒤 `ROLLBACK`.

계획서 §5 가 경고한 대로 **분포가 결론을 바꾼다.** 이 조회에서 결정적인 변수는 하나다.

> **잔류 건수가 `LIMIT`(101) 보다 많은가.** 적으면 조회는 전부를 찾아야 하므로 끝까지
> 훑는 수밖에 없다. 많을 때만 `LIMIT` 이 조기 종료를 만든다.

그래서 세 분포를 쟀다.

| 분포 | 대기 줄 | 잔류 | 뜻 |
|---|---|---|---|
| **최악** | 50,000 | 0 | 평상시. 끝까지 훑고 빈손 |
| **정상** | 50,000 | 50 | 실패가 조금 있다. `LIMIT` 미만 |
| **장애** | 50,000 | 5,000 | 결합이 무너졌다. `LIMIT` 이 걸린다 |

### 3-2. 결과

| 분포 | 인덱스 없음 | 인덱스 있음 | 플래너가 고른 것 |
|---|---|---|---|
| 최악 (잔류 0) | 20.372 ms | 22.318 ms | **동일** — Hash Anti Join, 인덱스 미사용 |
| 정상 (잔류 50) | 26.767 ms | 29.040 ms | **동일** — Hash Anti Join, 인덱스 미사용 |
| **장애 (잔류 5,000)** | 25.389 ms | **2.090 ms** | Nested Loop Anti Join — **인덱스 둘 다 사용, 12×** |

### 🔴 3-3. 평상시에 인덱스가 안 쓰이는 것은 정상이다

최악·정상 두 분포에서 **계획도 비용도 완전히 같다**(cost 5104.56 / 5103.11). 플래너가
인덱스를 무시한다.

```
->  Hash Anti Join  (cost=2978.09..5104.56)
      ->  Seq Scan on pending_event_metadata p   (rows=49992)
      ->  Seq Scan on betting_events b           (rows=50004)
```

**그 판단이 옳다.** 이유가 둘이다.

1. **`createdAt < 임계` 가 거의 아무것도 거르지 않는다.** 50,000 중 49,991 이 통과한다 —
   대기 줄은 몇 달에 걸쳐 쌓이고 임계는 분 단위이므로, 현실에서도 그렇다. 표의 99.98%
   를 고르는 조건에 인덱스를 쓰는 것은 손해다.
2. **찾아야 할 것이 `LIMIT` 보다 적으면 조기 종료가 불가능하다.** 잔류가 50건이면 그 50건을
   찾기 위해 어차피 전부 봐야 한다. 이때 Hash Anti Join(O(n+m))이 최선이다.

### ✅ 3-4. 장애 때 `LIMIT` 이 비로소 작동한다

잔류 5,000건에서 계획이 완전히 바뀐다.

```
[인덱스 있음]  Execution Time: 2.090 ms
 ->  Nested Loop Anti Join  (actual rows=101)
       ->  Index Scan using "pending_event_metadata_createdAt_idx"  (actual rows=1001)
       ->  Index Only Scan using "betting_events_metadataHash_idx"  (loops=1001)

[인덱스 없음]  Execution Time: 25.389 ms
 ->  Hash Anti Join  (actual rows=5000)
       ->  Seq Scan on pending_event_metadata p   (rows=49991)
       ->  Seq Scan on betting_events b           (rows=45004)
```

**읽는 행이 95,000 → 1,001 이다.** 인덱스가 없으면 `LIMIT 101` 이 적혀 있어도 해시 테이블을
통째로 만든 뒤에야 101건을 잘라낸다 — **상한이 장식이 된다.** S15P21A503-469 가 `LIMIT` 을
붙여 *"가져오는 행 수"* 를 유계로 만들었지만, *"훑는 행 수"* 를 유계로 만든 것은 이 인덱스
둘이다. 감사 DB-12 가 두 절반으로 나뉜 이유가 이것이다.

### 3-5. 그래서 이 인덱스는 값을 하는가 — 한다

평상시 수치만 보면 **손해처럼 보인다**(20.4 → 22.3 ms, 26.8 → 29.0 ms). 차이는 측정
노이즈 수준이고 계획이 동일하므로 인덱스 자체의 비용이 아니지만, **어느 쪽도 이득은
아니다.**

그런데 **이 화면은 평상시에 보는 화면이 아니다.** §0 에 적었듯 잔류 줄은 실패 신호이고,
관리자가 이 목록을 여는 것은 *"이벤트가 안 올라온다"* 는 상황에서다. **볼 필요가 생긴
순간이 곧 잔류가 쌓인 순간**이고, 그 순간에 12배다.

장애 대응 중의 25 ms 와 2 ms 는 사람이 체감하지 못할 수도 있다. 지금 규모에서는 그렇다.
**의미는 절대 시간이 아니라 기울기에 있다** — 인덱스 없이는 대기 줄이 늘어나는 만큼
선형으로 느려지고, 있으면 `LIMIT` 에서 멈춘다. 이 표는 단조 증가하는 설계다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 마이그레이션 생성·적용 | ✅ `20260916000504_add_stale_pending_indexes` — `CREATE INDEX` 2개 |
| ② | 스키마·DB 정합 (**완료 기준**) | ✅ `migrate diff --from-config-datasource --to-schema --exit-code` → **`No difference detected` · exit 0** |
| ③ | 마이그레이션 상태 | ✅ `23 migrations found` · **`Database schema is up to date!`** |
| ④ | 플래너 실측 | ✅ §3-2 표 — 세 분포 × 전/후, 같은 데이터에서 `DROP` → 측정 → `ROLLBACK` |
| ⑤ | 회귀 (단위) | ✅ **65 suites / 1,305 tests passed** — `develop`(`7f1a049`) 기준선과 동일 |
| ⑥ | 회귀 (e2e) | ✅ 통과 (§ 아래 표 밖 주석) |
| ⑦ | 린트·타입체크·경계 | ✅ `pnpm lint` · `pnpm typecheck` · `depcruise` **no violations** |
| ⑧ | 측정 데이터 정리 | ✅ 주입 10만 행 삭제 후 `VACUUM ANALYZE` — 시드 상태(`pending_event_metadata` 0 · `betting_events` 4) 복원 확인 |

---

## §5 남은 위험

- 🔴 **평상시에는 이득이 없다** (§3-3). 이 인덱스 둘을 정당화하는 것은 **장애 상황 하나**다.
  그 상황이 안 오면 순수한 쓰기 비용이다 — 다만 두 표 모두 쓰기가 드물다
  (`pending_event_metadata` 는 관리자 이벤트 생성 시, `betting_events` 는 인덱서 결합 시).
- 🔴 **분포가 결론을 바꾼다.** §3-1 의 세 분포는 내가 지어낸 것이다. 특히 *"잔류가 `LIMIT`
  보다 많은가"* 라는 경계를 내가 101 로 고정해 잡았다 — 실제 사고의 모양이 다르면 결과도
  다르다.
- **로컬 플래너 선택이 운영에서 같다는 보장은 없다.** 468 과 같은 한계다.
- ⚠️ **`$queryRaw` 는 그대로다.** `@unique` 를 안 걸었으므로 Prisma 관계를 만들 수 없고,
  따라서 469 가 고른 원시 SQL 형태가 유지된다. **의도한 것이다** — 필터를 SQL 로 내려야
  `LIMIT` 이 결과 기준으로 걸린다는 469 의 근거는 그대로 유효하다.
- **대기 줄 아카이빙은 다루지 않았다.** 표가 단조 증가하는 것은 설계이고, 바꾸려면 별도
  결정이 필요하다. 인덱스는 **증가 속도를 늦추지 않는다** — 증가해도 조회가 안 느려지게
  할 뿐이다.
