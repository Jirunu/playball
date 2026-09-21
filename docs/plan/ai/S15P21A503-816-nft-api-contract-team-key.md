# S15P21A503-816 — NFT 이미지 생성 API 계약에 team_key 필드 추가 (계획)

- **티켓**: [S15P21A503-816](https://ssafy.atlassian.net/browse/S15P21A503-816)
- **브랜치**: `docs/S15P21A503-816-nft-api-contract-team-key`
- **담당**: 박진우
- **완료 기준**: `POST /nft/generate` 요청에 `team_key` 필드를 추가하고,
  `users.supportedTeam`이 NULL일 때의 처리 방침을 문서에 명시한다.

## 왜 필요한가

S15P21A503-753이 확정한 계약(`docs/ai_api_contract.md` §7)에 구단 정보가
빠져 있었다 - GPU 생성 파이프라인(`generate_avatar(user_photo_path, team_key)`)이
어느 구단 유니폼을 입힐지 알아야 하는데 요청 본문에 그 값이 없어서 GPU 쪽
구현(S15P21A503-754)이 막혔다(GPU 서버 세션에서 발견해 handoff로 확인 요청).

## 조사 결과

- `users.supportedTeam`(`be/prisma/schema.prisma:82`, 응원 구단, S15P21A503-617/
  ADR-0013)이 이미 이 값을 갖고 있다. NULL 가능(미선택).
- 값 형식은 `@app/shared`의 `KboTeamCode`(`packages/shared/src/teams.ts`,
  `KBO_TEAMS` 10개 한글/영문 축약명)와 동일.
- FE 업로드 화면(S15P21A503-766, 최근 머지)도 업로드 시점에 팀을 새로 고르지
  않는다(`uploadPhoto(userId, file)`만 호출) - "이미 설정된 응원 구단을 서버가
  쓴다"는 전제와 일치함을 확인.
- GPU 쪽 템플릿 파일명(`tem/{team_key}_tem.png`) 10개와 `KBO_TEAMS` 10개 값을
  실측 대조 - **완전히 1:1 일치**(변환표 불필요).
- GPU→BE 역방향 조회(GPU가 `mint_id`로 BE에 재조회)는 ADR-0014의 EC2 인바운드
  차단 제약과 충돌해 기각 - BE가 값을 미리 조회해서 실어 보내는 쪽으로 결정.

## 무엇을 할 것인가

`docs/ai_api_contract.md` §7-2(`POST /nft/generate`)에 `team_key` 필드를
추가하고, 값의 출처(`users.supportedTeam`)·형식(`KboTeamCode`)·NULL 케이스
처리 방침(BE가 GPU 호출 전에 막아야 함)을 명시한다.

## 하지 않을 것

- `supportedTeam`이 NULL일 때의 실제 UX(안내 문구, 어디서 막을지)는 BE/FE가
  정한다 - 이 문서는 "NULL이면 GPU를 호출하면 안 된다"는 제약만 명시한다.
- GPU 쪽 템플릿 파일 구조·매핑 코드는 다루지 않는다 - GPU 파트 영역.

## 검증

- `team_key` 값 10개가 GPU 쪽 템플릿 파일명과 실측으로 일치하는지 확인(완료).
- 문서 수정이 기존 §7 스타일과 일관되는지 확인.
