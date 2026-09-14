# [S15P21A503-312] 마일리지 차감 내역 원장 도입 여부 결정 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-312](https://ssafy.atlassian.net/browse/S15P21A503-312) — `[BE] 마일리지 차감 내역 원장 도입 여부 결정` |
| **브랜치** | `docs/S15P21A503-312-mileage-ledger-decision` |
| **계획서** | [`docs/plan/backend/S15P21A503-312-mileage-ledger-decision.md`](../../plan/backend/S15P21A503-312-mileage-ledger-decision.md) |
| **ADR** | [`docs/adr/0008-raffle-mileage-deduction.md`](../../adr/0008-raffle-mileage-deduction.md) |
| **담당** | 이예준 · SP 3 |

**한 줄 결과** — 별도 마일리지 차감 원장이나 스냅샷 컬럼을 신설하지 않고, **`raffle_events.entryPrice` 를 생성 후 절대 수정 불가한 불변값(Immutable)으로 확정하여 역산 무결성을 유지하기로 결정했다([ADR-0008](../../adr/0008-raffle-mileage-deduction.md)).**

---

## §0 이 티켓은 "하지 않기로 한 결정"을 기록한다

`-202`(응모 투입) 결과 문서 §4-1 에서 출발한 티켓이다.

> 마일리지 차감 내역이 안 남는다. `quantity × entryPrice` 로 역산은 되지만, `entryPrice` 가 바뀌면 과거 역산이 통째로 틀어진다.

이 위험을 닫기 위해 `raffle_entries` 에 `spentMileage` 스냅샷 컬럼을 넣거나 원장 테이블을 만들자는 논의가 있었다.

그러나 깊이 검토한 결과 **스키마를 건드리지 않는 쪽(A안)이 맞았다.**
1. 마일리지 사용 내역을 조회하는 화면(소비자)이 프로젝트 백로그에 없다.
2. 이미 사용자가 마일리지를 내고 참여 중인 이벤트의 응모 가격(`entryPrice`)을 사후에 변경하는 것 자체가 비즈니스상 성립할 수 없다.
3. 현재 백엔드에는 이벤트 수정 API 가 아예 없다.

따라서 불필요한 테이블이나 컬럼을 추가하지 않고, **"`entryPrice` 는 생성 후 영원히 수정할 수 없는 불변값"** 으로 정책을 확정함으로써 역산 무결성을 완벽하게 보장했다.

---

## §1 구조 — 무엇이 바뀌었나

```text
docs/adr/0008-raffle-mileage-deduction.md              신규  ADR 작성 (A안 결정 및 근거 영구 보존)
docs/adr/README.md                                      수정  ADR 인덱스 표에 0008 추가
be/prisma/schema.prisma                                 수정  RaffleEvent.entryPrice 에 불변(Immutable) 규약 주석 명시
docs/result/backend/S15P21A503-202-raffle-entry.md      수정  §4-1 위험 항목을 '해결 완료' 로 갱신
docs/result/backend/S15P21A503-312-mileage-ledger-decision.md 신규  본 결과 문서
```

- **코드 로직 변경 0줄, 마이그레이션 0건.**
- `schema.prisma` 는 주석만 보강되었으므로 마이그레이션 diff 가 발생하지 않는다.

---

## §2 선택지 검토와 결정

| 안 | 내용 | 마이그레이션 | 판정 | 기각/채택 사유 |
|---|---|---|---|---|
| **A** | **원장/스냅샷 미도입 (역산 유지 + entryPrice 불변)** | **없음** | ✅ **최종 결정** | **가장 단순하며 비즈니스 규칙에 완벽히 부합함** |
| **B** | `raffle_entries` 에 `spentMileage` 스냅샷 추가 | 컬럼 1개 | ❌ 기각 | `entryPrice` 가 불변이면 역산이 깨지지 않으므로 불필요한 스키마 변경 |
| **C** | 마일리지 전용 원장 테이블 신설 | 테이블 1개 | ❌ 기각 | 소비할 화면이 없고, 즉시 확정 흐름이라 체인 중간 상태 관리 불필요 |
| **D** | `mileage_grants` 양방향 확장 | 제약 변경 | ❌ 기각 | `betId` NOT NULL/UNIQUE 해제 시 인덱서 멱등성이 깨짐 |

---

## §3 완료 기준 3번 충족 — `entryPrice` 변경 차단 장치

티켓 완료 기준 3번(*"두지 않기로 하면 역산이 깨지는 조건(entryPrice 변경)을 어디서 막는지 명시한다"*)에 따라 다음 3단계 방어벽을 세웠다:

1. **API / DTO 계층 (미래 대비)**
   - 향후 관리자 이벤트 수정 API 가 추가되더라도, 수정 요청 DTO 에서 `entryPrice` 는 원천 배제한다 (`title`, `description`, `imageUrl` 등 표시 필드 및 마감 시각 등 비금전 필드만 허용).
2. **서비스 계층**
   - `RaffleEventsService` 에 `entryPrice` 를 갱신하는 쿼리나 메서드를 작성하지 않는다.
3. **스키마 주석 규약 (`schema.prisma`)**
   - `RaffleEvent.entryPrice` 필드에 다음과 같이 명시했다:
     ```prisma
     // 1엔트리당 차감 마일리지 — 이벤트별 관리자 입력.
     // **불변값(Immutable)**: 과거 투입액 역산(quantity × entryPrice) 무결성 보장을 위해 생성 후 수정 금지 (ADR-0008).
     entryPrice  BigInt
     ```

---

## §4 검증 결과

1. **ADR-0008 등록 완료**: 4개 선택지 분석, 기각 사유, `entryPrice` 불변 정책이 `docs/adr/0008-raffle-mileage-deduction.md` 에 기록됨.
2. **선행 티켓 위험 해소**: `docs/result/backend/S15P21A503-202-raffle-entry.md` §4-1 위험 항목이 🟢 [해결됨] 으로 갱신됨.
3. **스키마 규약 반영**: `be/prisma/schema.prisma` 주석 보강 완료.
4. **코드 변경 없음**: 애플리케이션 로직 및 마이그레이션 변경이 없으므로 `pnpm lint`·`typecheck` 실행 대상이 아님.

---

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. 투입 취소·환불 검토 → [S15P21A503-313](https://ssafy.atlassian.net/browse/S15P21A503-313)

이 티켓은 "차감 내역의 보존/역산 방식" 을 다루었으며, 취소나 환불 시 마일리지를 어떻게 돌려줄 것인가는 `-313` 에서 독립적으로 다룬다.
이때도 `entryPrice` 가 불변이므로 `quantity × entryPrice` 로 정확한 환불액을 산출할 수 있다.

### 5-2. 향후 이벤트 수정 API 개발 시 주의

나중에 관리자 이벤트 수정 기능이 기획되더라도, 작업자는 [ADR-0008](../../adr/0008-raffle-mileage-deduction.md) 에 따라 `entryPrice` 를 수정 가능 필드에 포함해서는 안 된다.
