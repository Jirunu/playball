#!/usr/bin/env bash
# 개발용: kbo-scraper(8020) / kbo-chatbot(8010) / server(8000) / kbo-web-prototype(3000)를
# 한 번에 띄운다. Ctrl+C로 4개 전부 종료. 대시보드는 http://localhost:8010/dashboard.html
# 실행: ai/dev-all.sh  (ai/.env가 이미 채워져 있어야 함)
set -e
cd "$(dirname "$0")"

pids=()
cleanup() {
  echo "종료 중..."
  kill "${pids[@]}" 2>/dev/null
}
trap cleanup EXIT INT TERM

(cd kbo-scraper && python schedule_server.py) &
pids+=($!)

(cd kbo-chatbot && python server.py) &
pids+=($!)

(cd server && uv run uvicorn kbo_ai_server.main:app --port 8000) &
pids+=($!)

(cd kbo-web-prototype && npm run dev) &
pids+=($!)

echo "4개 서비스 기동 중... http://localhost:8010/dashboard.html 에서 확인"

wait
