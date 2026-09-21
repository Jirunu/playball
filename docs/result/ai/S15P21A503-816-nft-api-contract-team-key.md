# S15P21A503-816 — NFT 이미지 생성 API 계약에 team_key 필드 추가 (결과)

- **티켓**: [S15P21A503-816](https://ssafy.atlassian.net/browse/S15P21A503-816)
- **브랜치**: `docs/S15P21A503-816-nft-api-contract-team-key`
- **계획 문서**: [plan/ai/S15P21A503-816-nft-api-contract-team-key.md](../../plan/ai/S15P21A503-816-nft-api-contract-team-key.md)
- **결과**: `docs/ai_api_contract.md` §7-2에 `team_key` 필드를 추가했다. 값은
  `users.supportedTeam`에서 오고, GPU 쪽 템플릿 10개와 1:1 일치를 실측으로
  확인했다.

## 구조 — 무엇이 바뀌었는지

```
docs/ai_api_contract.md
  └─ §7-2 POST /nft/generate
       └─ 요청 body에 "team_key": "한화" 예시 추가 + 출처·형식·NULL 케이스 설명 문단
```

## 그다음 코드 — 왜 이렇게 했는가

S15P21A503-753 계약 설계 당시, NFT 카드가 "구단 카드"라는 걸 놓치고 사진·
`mint_id`만으로 요청 스키마를 짰다. GPU 서버 쪽에서 실제 생성 함수
(`generate_avatar(user_photo_path, team_key)`)를 붙이려다 이 구멍을 발견해서
GPU 서버 세션 → 사용자 → 이 세션으로 확인 요청이 왔다.

저장소를 조사한 결과 이미 있는 값이었다 - `users.supportedTeam`(응원 구단,
S15P21A503-617/ADR-0013)이 정확히 이 용도로 존재하고 있었다. GPU가
`mint_id`로 BE에 역으로 물어보는 방식도 검토했지만, ADR-0014가 이미
"EC2 인바운드가 막혀 GPU→BE 호출 자체를 못 쓴다"고 못박아둔 것과 정면으로
충돌해서 기각했다 - 대신 BE가 이미 아는 값을 요청에 실어 보내는 쪽으로
결정했다(GPU→BE 새 경로를 열지 않음, 기존 "BE가 GPU를 부르기만 한다" 방향
유지).

값 형식이 실제로 맞는지 **말로만 확인하지 않고 실측**했다 - `KBO_TEAMS`
(`packages/shared/src/teams.ts`) 10개 코드와 GPU 쪽이 알려준 템플릿 파일명
10개를 하나씩 대조해서 완전 일치를 확인한 뒤 문서에 반영했다.

## 검증 결과

- `KBO_TEAMS` 10개 코드(한화·롯데·두산·LG·삼성·KIA·SSG·KT·NC·키움)와 GPU
  템플릿 파일명(`tem/{team_key}_tem.png`) 10개 - **10/10 일치**.
- FE 업로드 화면(S15P21A503-766, 최근 머지)이 업로드 시점에 팀을 새로 안 받는
  것을 확인 - "이미 설정된 값을 서버가 쓴다"는 결론과 배치되지 않음.
- 문서 전용 변경이라 `pytest`/`ruff` 대상 아님.

## 아직 안 끝난 것 / 남은 위험

- **`users.supportedTeam`이 NULL(응원 구단 미선택)인 사용자의 처리 흐름은
  이 문서가 정하지 않는다** - "GPU를 호출하기 전에 막아야 한다"는 제약만
  명시했고, 실제 UX(안내 문구, 어느 화면에서 막을지)는 BE/FE가 별도로 정해야
  한다.
- GPU 서버 세션에 이 결과를 전달했고, 구현(S15P21A503-754)을 이어서 진행할
  예정 - 이 저장소 밖(GPU 서버) 작업이라 여기서는 확인 불가.
