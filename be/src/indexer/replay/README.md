# indexer/replay

프로젝션 전체 재구축(`pnpm replay`).

프로젝션 비우기 → `chain_events` 를 `(blockNumber, logIndex)` 순으로 스트리밍 →
**폴러와 동일한 HANDLERS 를 재실행**. 전체가 한 트랜잭션이라 중간에 죽으면 통째로 롤백된다.

같은 핸들러를 공유한다는 성질이 깨지면 replay 는 거짓말을 하게 된다.
그래서 비울 테이블 목록(`resetProjections`)도 `handlers/` 안에 함께 둔다.

**커서는 건드리지 않는다.** 커서는 프로젝션이 아니라 원장의 메타데이터다.
폴러는 이벤트가 없는 구간도 지나가며 전진시키므로 `커서 > 원장 마지막 블록` 이 정상 상태이고,
원장 기준으로 "복원" 하면 오히려 뒤로 밀린다.

`AppModule` 이 아니라 전용 `ReplayModule` 로 띄운다. `AppModule` 을 쓰면
스케줄러가 같이 살아나 재구축 도중 폴러가 같은 테이블에 쓴다.
