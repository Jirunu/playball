# @app/test-vectors

컨트랙트 테스트와 백엔드 미리보기 계산 테스트가 **같은 파일을 읽는다.** (규칙 1 — 도메인 규칙을 백엔드에서 재구현하지 않는다)

양쪽 다 TypeScript 이므로 git 서브모듈 대신 pnpm 워크스페이스 패키지로 둔다.
`be/package.json` 과 `contracts/package.json` 에 `"@app/test-vectors": "workspace:*"` 를 추가하면 상대 경로 없이 import 된다.

- 금액은 반드시 **문자열로 직렬화**하고 `BigInt` 로 파싱한다. `number` 로 읽는 순간 컨트랙트의 uint256 연산과 어긋난다.
- 정산 산식이 확정되면 `payout/*.json` 부터 채운다. 아직 확정 전이라 픽스처는 비어 있다.
