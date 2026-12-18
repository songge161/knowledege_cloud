"""Call the configured OpenAI-compatible model."""

from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from .model_settings import configuration


class OutputLimitReached(Exception):
    def __init__(self, detail, partial):
        super().__init__(detail)
        self.partial = partial


def response_text(body, protocol):
    if protocol == "responses":
        text = "\n".join(
            part["text"]
            for item in body.get("output", [])
            if item.get("type") == "message"
            for part in item.get("content", [])
            if part.get("type") == "output_text" and isinstance(part.get("text"), str)
        )
        length_limit = (
            body.get("status") == "incomplete"
            and (body.get("incomplete_details") or {}).get("reason") == "max_output_tokens"
        )
        return text, length_limit
    choice = body["choices"][0]
    return choice["message"]["content"], choice.get("finish_reason") == "length"


async def complete(messages: list[dict], *, max_output_tokens: int | None = None, image: str | None = None) -> str:
    config = configuration()
    if not config.configured:
        raise HTTPException(503, "知识云模型尚未配置。请在「设置 → AI 接口配置」填写连接信息。")
    headers = {"Authorization": f"Bearer {config.apiKey}"} if config.apiKey else {}
    limits = [limit for limit in (max_output_tokens, config.maxOutputTokens) if limit is not None]
    if image:
        text = messages[-1]["content"]
        if config.protocol == "responses":
            parts = [{"type": "input_text", "text": text}, {"type": "input_image", "image_url": image}]
        else:
            parts = [{"type": "text", "text": text}, {"type": "image_url", "image_url": {"url": image}}]
        messages = [*messages[:-1], {"role": "user", "content": parts}]
    if config.protocol == "responses":
        payload = {"model": config.modelId, "input": messages, "store": False}
        limit_field = "max_output_tokens"
    else:
        payload = {"model": config.modelId, "messages": messages, "stream": False}
        limit_field = (
            "max_completion_tokens"
            if urlsplit(config.baseUrl).hostname == "api.openai.com"
            else "max_tokens"
        )
    if limits:
        payload[limit_field] = min(limits)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=12)) as client:
            response = await client.post(config.endpoint, headers=headers, json=payload)
            response.raise_for_status()
            answer, length_limit = response_text(response.json(), config.protocol)
            if length_limit:
                detail = (
                    "低消耗模式已达到回答上限，请缩小问题或切换到标准。"
                    if max_output_tokens is not None and min(limits) == max_output_tokens
                    else "模型已达到当前回答上限，请缩小问题或检查 AI 接口的输出设置。"
                )
                raise OutputLimitReached(detail, answer if isinstance(answer, str) else "")
            if isinstance(answer, str) and answer.strip():
                return answer
    except httpx.TimeoutException as error:
        raise HTTPException(504, "模型响应超时。") from error
    except httpx.HTTPStatusError as error:
        code = error.response.status_code
        if code in (401, 403):
            raise HTTPException(503, "模型服务拒绝了凭据，请检查「设置 → AI 接口配置」。") from error
        if code == 429:
            raise HTTPException(429, "模型请求达到提供商限额。") from error
        if image and code in (400, 413, 415, 422):
            raise HTTPException(502, "模型未接受题图，请检查当前模型是否支持图片，或裁剪后重试。") from error
        raise HTTPException(502, "模型服务返回错误。") from error
    except (httpx.RequestError, AttributeError, KeyError, TypeError, ValueError, IndexError) as error:
        raise HTTPException(502, "无法读取模型回复。") from error
    raise HTTPException(502, "模型没有返回可用正文。")
