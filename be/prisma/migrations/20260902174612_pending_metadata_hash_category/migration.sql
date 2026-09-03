-- 대기 줄의 결합 키를 chainEventId → metadataHash 로 옮긴다 (S15P21A503-177).
-- chainEventId 는 지우지 않고 NOT NULL 만 푼다 — 지금 지우면 indexer/handlers/event-created.ts
-- 가 컴파일되지 않는다. 컬럼 제거는 S15P21A503-264 가 한다.
--
-- category 와 metadataHash 를 기본값 없이 NOT NULL 로 넣는다. 이 테이블은 아직 비어 있고
-- (개발 단계, 쓰는 API 가 이 티켓에서 처음 생긴다) 기존 행에 채울 의미 있는 값도 없다.

-- AlterTable
ALTER TABLE "pending_event_metadata" ADD COLUMN     "category" VARCHAR(50) NOT NULL,
ADD COLUMN     "metadataHash" VARCHAR(66) NOT NULL,
ALTER COLUMN "chainEventId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "pending_event_metadata_metadataHash_key" ON "pending_event_metadata"("metadataHash");
