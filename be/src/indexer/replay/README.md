# indexer/replay

프로젝션 전체 재구축(`pnpm replay`).

프로젝션 비우기 → `chain_events` 를 `(blockNumber, logIndex)` 순으로 스트리밍 →
**폴러와 동일한 HANDLERS 를 재실행**. 전체가 한 트랜잭션이라 중간에 죽으면 통째로 롤백된다.

같은 핸들러를 공유한다는 성질이 깨지면 replay 는 거짓말을 하게 된다.
그래서 비울 테이블 목록(`resetProjections`)도 `handlers/` 안에 함께 둔다.

## 🔴 잔액은 재구축하지 않는다 (ADR-0011)

**잔액 4칸(`softBalance`·`hardBalance`·`softReserved`·`hardReserved`)과 `bets` 의 예약
2칸은 replay 의 범위 밖이다.** 지우지도 만들지도 않는다 — 원장에 대응물이 없기 때문이다.
Soft 는 체인에 존재조차 하지 않고, Hard 는 RPC 조회(`balanceOf`)가 필요하며, 행별 예약은
**접수 그 순간의 잔액**에 의존해 복원 자체가 성립하지 않는다.

잔액을 바꾸는 호출자 11곳 중 **replay 가 재생하는 것은 3곳뿐**이다. 나머지는 API·스케줄러·
워커라 `HANDLERS` 에 없다 — `indexer/` 안에 있는 `confirmToHard`(민팅 확정)조차 스케줄러라
재생되지 않는다.

⚠️ **그래서 *"프로젝션 망가졌으니 replay 돌리자"* 로 잔액이 고쳐지지 않는다.** 종료 로그가
그 사실을 한 줄로 말한다. 어긋난 잔액을 **찾는** 것은 대사(reconciliation)의 몫이고,
그 도구는 **`pnpm reconcile` 로 있다**(`src/reconcile/`, S15P21A503-586).
🔴 **다만 대사도 보고만 하고 고치지는 않는다**(`reconcile.service.ts:3`) — 고치는 것은 여전히 손이다.

🔴 `resetProjections` 의 삭제 목록을 넓히면 사고가 난다 — `bets` 를 넣으면 사용자 데이터가
영구히 사라지고, `mileage_grants` 를 넣으면 적립이 이중·삼중이 된다(둘 다 실측). 넓히려면
**ADR-0011 을 먼저 갱신한다.** 두 경로는 `test/replay.integration-spec.ts` 와
`test/settle.integration-spec.ts` 가 잠그고 있다.

**커서는 건드리지 않는다.** 커서는 프로젝션이 아니라 원장의 메타데이터다.
폴러는 이벤트가 없는 구간도 지나가며 전진시키므로 `커서 > 원장 마지막 블록` 이 정상 상태이고,
원장 기준으로 "복원" 하면 오히려 뒤로 밀린다.

`AppModule` 이 아니라 전용 `ReplayModule` 로 띄운다. `AppModule` 을 쓰면
스케줄러가 같이 살아나 재구축 도중 폴러가 같은 테이블에 쓴다.
