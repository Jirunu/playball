# kbo-ai-server

AI 파트 독립 FastAPI 서버. `/summary`, `/qna`, `/recap`, RAG를 담당하며
블록체인/프론트/백엔드 파트와는 API 계약으로만 연동한다. 설계 원칙은
`../CLAUDE.md` 참고.

## 실행

```bash
cd ai/server
uv sync
cp .env.example .env   # 필요 시 값 채우기
uv run uvicorn kbo_ai_server.main:app --reload
```

`http://localhost:8000/health` 로 기동 확인.

## 테스트

```bash
uv run pytest
```

## 구조

```text
src/kbo_ai_server/
├── main.py       # FastAPI 앱 엔트리포인트
├── config.py     # 환경변수 설정 (pydantic-settings)
└── routers/      # 엔드포인트 (아직 health만 있음, 이후 summary/qna/recap 추가)
tests/
```
