"""터미널 질의응답 REPL (테스트용). 실행 전 indexer.py로 색인부터 해야 함.

실행: python chat.py
"""

import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

from answer import generate_answer
from guardrails import EVASIVE_RESPONSE, contains_banned_prediction_language
from retriever import retrieve, where_for_question


def main() -> None:
    print("KBO 기록 챗봇 (종료: exit)")
    while True:
        question = input("\n질문> ").strip()
        if question in ("exit", "quit"):
            break
        if not question:
            continue
        if contains_banned_prediction_language(question):
            print(EVASIVE_RESPONSE)
            continue

        chunks = retrieve(question, where=where_for_question(question))
        print(generate_answer(question, chunks))


if __name__ == "__main__":
    main()
