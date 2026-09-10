-- 충전 장애 복구용 칸 둘 (S15P21A503-359)
--
-- 둘 다 `ADD COLUMN` 이고 기존 데이터를 건드리지 않는다. 롤백은 `DROP COLUMN` 둘이다.
--
-- ## point_transactions.mintAttempts
--
-- 이 민팅의 브로드캐스트 시도 횟수. `CHARGE_REMINT_MAX_ATTEMPTS` 를 넘으면 워커가
-- 재브로드캐스트를 멈춘다. 상한이 없으면 체인이 오래 죽었을 때 같은 서명본을 영원히
-- 다시 보낸다.
--
-- **기존 줄은 0 으로 들어간다.** 그래서 이관 직후에는 아직 아무것도 안 보낸 것처럼
-- 보이는데, 그것이 안전한 방향이다 — 상한에 걸려 조기에 수동 확인 대상이 되는 것보다
-- 몇 번 더 재전송하는 쪽이 낫다(재전송은 같은 바이트라 이중 민팅이 아니다).
--
-- ## users.reconciledAt
--
-- 이 사용자의 잔액을 마지막으로 체인과 대사한 시각. 후보를 `reconciledAt < updatedAt`
-- 으로 좁혀 **잔액이 바뀐 사람만** 다시 묻는다.
--
-- **기존 줄은 NULL 로 들어간다.** NULL 은 *"한 번도 대사한 적 없다"* 이므로 전원이 첫
-- 후보가 되고, 정지 상태인 사람부터 한 번씩 대사한 뒤 조용해진다.

-- AlterTable
ALTER TABLE "point_transactions" ADD COLUMN     "mintAttempts" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "reconciledAt" TIMESTAMPTZ(3);
