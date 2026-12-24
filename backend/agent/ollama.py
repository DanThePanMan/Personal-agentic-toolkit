from collections.abc import AsyncIterator
from dataclasses import dataclass
import json

import httpx

from backend import config

DEFAULT_CONTEXT_WINDOW = 8192
_context_windows: dict[str, int] = {}


@dataclass(frozen=True)
class OllamaReply:
    content: str
    model: str
    token_count: int | None


@dataclass(frozen=True)
class OllamaStreamChunk:
    thinking: str
    content: str
    done: bool
    model: str
    token_count: int | None = None


async def get_context_window(model: str | None = None) -> int:
    if config.OLLAMA_CONTEXT_LENGTH:
        return config.OLLAMA_CONTEXT_LENGTH

    target_model = model or config.OLLAMA_MODEL
    if target_model in _context_windows:
        return _context_windows[target_model]

    async with httpx.AsyncClient(timeout=5.0) as client:
        try:
            ps_response = await client.get(f"{config.OLLAMA_BASE_URL}/api/ps")
            if ps_response.is_success:
                for entry in ps_response.json().get("models", []):
                    name = entry.get("name") or entry.get("model") or ""
                    if name == target_model or name.startswith(f"{target_model}:"):
                        ctx = entry.get("context_length")
                        if isinstance(ctx, int) and ctx > 0:
                            _context_windows[target_model] = ctx
                            return ctx
        except httpx.HTTPError:
            pass

        try:
            show_response = await client.post(
                f"{config.OLLAMA_BASE_URL}/api/show",
                json={"model": target_model},
            )
            if show_response.is_success:
                model_info = show_response.json().get("model_info") or {}
                for key, value in model_info.items():
                    if key.endswith(".context_length") and isinstance(value, int) and value > 0:
                        _context_windows[target_model] = value
                        return value
        except httpx.HTTPError:
            pass

    return DEFAULT_CONTEXT_WINDOW


async def chat_completion(
    messages: list[dict[str, str]],
    model: str | None = None,
    timeout: float = 120.0,
    think: bool | None = None,
) -> OllamaReply:
    target_model = model or config.OLLAMA_MODEL
    payload: dict[str, object] = {
        "model": target_model,
        "messages": messages,
        "stream": False,
    }
    if think is not None:
        payload["think"] = think

    async with httpx.AsyncClient(timeout=timeout) as client:
        response = await client.post(
            f"{config.OLLAMA_BASE_URL}/api/chat",
            json=payload,
        )
        response.raise_for_status()

    data = response.json()
    prompt_tokens = data.get("prompt_eval_count")
    completion_tokens = data.get("eval_count")
    token_count: int | None = None
    if isinstance(prompt_tokens, int) and isinstance(completion_tokens, int):
        token_count = prompt_tokens + completion_tokens
    elif isinstance(prompt_tokens, int):
        token_count = prompt_tokens

    return OllamaReply(
        content=data["message"]["content"],
        model=data.get("model") or target_model,
        token_count=token_count,
    )


async def stream_chat_completion(
    messages: list[dict[str, str]],
    model: str | None = None,
    timeout: float = 180.0,
    think: bool | None = None,
) -> AsyncIterator[OllamaStreamChunk]:
    target_model = model or config.OLLAMA_MODEL
    payload: dict[str, object] = {
        "model": target_model,
        "messages": messages,
        "stream": True,
    }
    if think is not None:
        payload["think"] = think

    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream(
            "POST",
            f"{config.OLLAMA_BASE_URL}/api/chat",
            json=payload,
        ) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line:
                    continue
                data = json.loads(line)
                message = data.get("message") or {}
                done = bool(data.get("done"))
                token_count: int | None = None
                if done:
                    prompt_tokens = data.get("prompt_eval_count")
                    completion_tokens = data.get("eval_count")
                    if isinstance(prompt_tokens, int) and isinstance(completion_tokens, int):
                        token_count = prompt_tokens + completion_tokens
                    elif isinstance(prompt_tokens, int):
                        token_count = prompt_tokens

                yield OllamaStreamChunk(
                    thinking=message.get("thinking") or "",
                    content=message.get("content") or "",
                    done=done,
                    model=data.get("model") or target_model,
                    token_count=token_count,
                )
