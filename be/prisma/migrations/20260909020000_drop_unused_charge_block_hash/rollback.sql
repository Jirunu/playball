-- 되돌리기 — 충전 블록 해시 칸 복구 (S15P21A503-358)
--
-- 🔴 **Prisma 는 이 파일을 실행하지 않는다.** down 마이그레이션이라는 개념이 없다.
-- 운영자가 psql 로 직접 돌리는 파일이다.
--
-- ## 되돌려도 잃는 것이 없다
--
-- 제거 시점에 이 컬럼은 전부 NULL 이었고(마이그레이션의 자기검증이 그것을 확인한다),
-- 복구도 NULL 인 칸을 다시 만드는 것이 전부다. 값을 되살릴 필요가 없다.
--
-- 되돌릴 이유가 생긴다면 그것은 *"충전 줄에 해시를 직접 들고 있어야 한다"* 는 설계 변경이고,
-- 그때는 **채우는 코드를 함께 넣어야 한다** — 그러지 않으면 같은 죽은 칸이 다시 생긴다.
--
-- ## 마이그레이션 이력도 함께 지운다
--
-- 이 파일만 돌리면 `_prisma_migrations` 에 적용 기록이 남아 다음 `migrate deploy` 가
-- 이 마이그레이션을 건너뛴다. 맨 아래 DELETE 가 그 기록을 지운다.

ALTER TABLE "point_transactions" ADD COLUMN "blockHash" VARCHAR(66);

DELETE FROM "_prisma_migrations"
 WHERE "migration_name" = '20260909020000_drop_unused_charge_block_hash';
