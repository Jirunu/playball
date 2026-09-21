-- 생성 결과 수신 워커가 쓰는 칸, 그리고 원본 사진 칸의 제거 (S15P21A503-759).
--
-- ## 🔴 `sourceImage` 를 없앤다
--
-- ADR-0014 는 원본을 DB `bytea` 에 두고 *"생성 성공 즉시 NULL"* 로 정했지만, 그 근거는
-- *"생성에 수십 초가 걸려 요청 핸들러 안에서 끝낼 수 없다"* 였다. **그것은 생성 완료를
-- 기다리는 이야기다** — 계약(`docs/ai_api_contract.md` §7-2, ADR 보다 이틀 늦게 확정)의
-- `POST /nft/generate` 는 202 를 즉시 돌려준다. 시작은 느리지 않다.
--
-- 그래서 업로드 요청이 받은 바이트를 **그 자리에서 GPU 로 넘기고 DB 에 남기지 않는다.**
-- 얼굴 사진이 Postgres 에 머무는 구간이 사라지므로 파기 로직도, 파기를 놓칠 자리도 없다.
--
-- ⚠️ 잃는 것: 일시적 GPU 장애의 자동 재시도. 되살릴 사진이 없으므로 사용자가 다시 올린다.
--
-- ## 남기는 칸
--
-- `gpuJobId` 는 폴링의 열쇠다. EC2 가 80·443 인바운드를 막아 GPU 콜백을 못 받으므로
-- (ADR-0014 §맥락 ④) BE 가 물어보는 쪽이다.
--
-- 상한 판정은 `createdAt` 으로 한다. 업로드와 GPU 시작이 같은 요청 안에서 끝나 둘의 간격이
-- 1~2초라, 별도 시작 시각 칸을 둘 이유가 없다.
ALTER TABLE "nft_mints" DROP COLUMN "sourceImage";

ALTER TABLE "nft_mints" ADD COLUMN     "generationFailReason" VARCHAR(200),
ADD COLUMN     "gpuJobId" VARCHAR(64);
