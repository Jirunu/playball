package com.ssafy.kboscraper.api.properties

import org.springframework.boot.context.properties.ConfigurationProperties

@ConfigurationProperties("gms")
class GmsProperties(
    val apiKey: String?,
    val baseUrl: String = "https://gms.ssafy.io/gmsapi/api.openai.com/v1",
    val model: String = "gpt-4.1-mini"
)
