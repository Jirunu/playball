# contracts

Hardhat 컨트랙트. **3주차 합류 예정.**

컨트랙트는 백엔드의 하위 산출물이 아니라 도메인 **규칙의 원본**이므로 저장소 최상위에 둔다.
로컬 노드는 체인 ID 31337 로 띄운다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
```

정산·미리보기 산식 테스트는 `packages/test-vectors` 의 픽스처를 백엔드와 공유한다. (규칙 1)
