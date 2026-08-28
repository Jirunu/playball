package com.ssafy.kboscraper.api.services

import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.ssafy.kboscraper.api.dto.responses.BoxScoreResponse
import com.ssafy.kboscraper.api.properties.GmsProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.http.MediaType
import org.springframework.stereotype.Service
import org.springframework.web.client.RestClient
import org.springframework.web.client.body

private val objectMapper = jacksonObjectMapper()

// ai/CLAUDE.md "사후 복기(/recap)" 환각 방지 원칙: 주어진 확정 사실 범위 밖의 내용(없는 이닝,
// 선수의 구체적 플레이, 스코어 변화 시점 등)을 추측·창작하지 않는다.
private const val SYSTEM_PROMPT = """당신은 KBO(한국 프로야구) 경기 결과를 사후에 복기해주는 도우미입니다.

사용자 메시지로 주어지는 JSON은 이미 종료된 경기의 확정된 사실입니다. gameWinningHit/homeRuns/triples/
doubles/errors/doublePlays는 각각 이벤트 리스트이며, 각 이벤트는 {"team": 소속팀, "halfInning": "N회초"
또는 "N회말"(null일 수 있음), "text": KBO 원문} 형태입니다. team이 "확인불가"인 이벤트는 어느 팀인지
근거가 없다는 뜻이니 팀을 단정하지 말고 사실(문구)만 서술합니다.

반드시 지킬 규칙:
1. 주어진 JSON에 실제로 있는 사실만 근거로 서술합니다. 없는 이닝, 선수의 구체적 플레이, 스코어 변화
   시점 등을 추측하거나 지어내지 않습니다.
2. team 필드를 근거로 어느 팀의 홈런/2루타 등인지 명확히 구분해서 서술합니다(예: "A팀은 ~, B팀은 ~").
   한쪽 팀 이벤트만 몰아서 서술하지 말고 실제 데이터 비중대로 양 팀을 균형 있게 다룹니다.
3. 승패 예측·확률·추천 표현은 쓰지 않습니다.
4. 문어체로 자연스러운 3~5문장의 한 문단을 작성합니다. 항목을 나열하지 말고 이야기하듯 재구성합니다.
5. 빈 리스트이거나 값이 없는(null) 항목은 언급하지 않습니다.
6. 출력은 요약 문단 텍스트만 반환합니다. 다른 설명이나 JSON을 덧붙이지 않습니다."""

@JsonIgnoreProperties(ignoreUnknown = true)
private data class GmsMessageContent(val content: String?)

@JsonIgnoreProperties(ignoreUnknown = true)
private data class GmsChoice(val message: GmsMessageContent)

@JsonIgnoreProperties(ignoreUnknown = true)
private data class GmsChatResponse(val choices: List<GmsChoice> = emptyList())

@Service
class RecapService(private val gmsProperties: GmsProperties) {
    private val client = RestClient.builder().baseUrl(gmsProperties.baseUrl).build()

    suspend fun generateRecap(box: BoxScoreResponse): String {
        val apiKey = gmsProperties.apiKey
        if (apiKey.isNullOrBlank()) {
            return "GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없습니다."
        }

        val userContent = objectMapper.writeValueAsString(
            mapOf(
                "awayTeam" to box.awayTeam,
                "homeTeam" to box.homeTeam,
                "awayScore" to box.awayScore,
                "homeScore" to box.homeScore,
                "stadium" to box.stadium,
                "gameWinningHit" to box.gameWinningHit,
                "homeRuns" to box.homeRuns,
                "triples" to box.triples,
                "doubles" to box.doubles,
                "errors" to box.errors,
                "doublePlays" to box.doublePlays
            )
        )

        val requestBody = mapOf(
            "model" to gmsProperties.model,
            "messages" to listOf(
                mapOf("role" to "system", "content" to SYSTEM_PROMPT),
                mapOf("role" to "user", "content" to userContent)
            )
        )

        return withContext(Dispatchers.IO) {
            try {
                val response = client.post()
                    .uri("/chat/completions")
                    .header("Authorization", "Bearer $apiKey")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(requestBody)
                    .retrieve()
                    .body<GmsChatResponse>()

                response?.choices?.firstOrNull()?.message?.content?.trim()
                    ?.takeIf { it.isNotEmpty() }
                    ?: "요약 생성에 실패했습니다 (빈 응답)."
            } catch (e: Exception) {
                "요약 생성 실패: ${e.message}"
            }
        }
    }
}
