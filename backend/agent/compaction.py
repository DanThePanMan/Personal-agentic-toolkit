from collections.abc import Sequence
from typing import Any

from backend.agent.ollama import chat_completion
from backend.db import get_connection, load_active_context, utc_now

SYSTEM_PROMPT = "You are a helpful personal assistant."
COMPACTION_SYSTEM_PROMPT = (
    "You summarize conversation history so a personal assistant can continue seamlessly. "
    "Produce a concise, structured summary preserving key facts, user preferences, decisions, "
    "technical details, and open tasks. Do not add commentary or preamble."
)

AUTO_COMPACT_RATIO = 0.75
TAIL_TOKEN_RATIO = 0.25
MIN_TAIL_MESSAGES = 2


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def build_prompt_messages(
    uncompacted_messages: Sequence[Any],
    latest_compaction: Any | None,
    new_user_message: str,
) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = [{"role": "system", "content": SYSTEM_PROMPT}]
    if latest_compaction is not None:
        messages.append(
            {
                "role": "system",
                "content": f"Summary of earlier conversation:\n{latest_compaction['summary']}",
            }
        )
    for item in uncompacted_messages:
        messages.append({"role": item["role"], "content": item["content"]})
    messages.append({"role": "user", "content": new_user_message})
    return messages


async def compact_conversation(
    conversation_id: str,
    context_window: int,
    incoming_text: str | None = None,
    force: bool = False,
) -> dict[str, Any] | None:
    with get_connection() as conn:
        latest_compaction, uncompacted_messages = load_active_context(conn, conversation_id)

    if len(uncompacted_messages) <= MIN_TAIL_MESSAGES:
        return None

    if not force:
        active_tokens = 0
        last_measured_idx = -1
        for idx in range(len(uncompacted_messages) - 1, -1, -1):
            measured = uncompacted_messages[idx]["token_count"]
            if isinstance(measured, int) and measured > 0:
                active_tokens = measured
                last_measured_idx = idx
                break

        if last_measured_idx >= 0:
            for item in uncompacted_messages[last_measured_idx + 1 :]:
                active_tokens += _estimate_tokens(item["content"])
        else:
            if latest_compaction is not None:
                active_tokens += _estimate_tokens(latest_compaction["summary"])
            for item in uncompacted_messages:
                active_tokens += _estimate_tokens(item["content"])

        if incoming_text:
            active_tokens += _estimate_tokens(incoming_text)

        if active_tokens < int(context_window * AUTO_COMPACT_RATIO):
            return None

    tail_budget = int(context_window * TAIL_TOKEN_RATIO)
    tail_count = 0
    tail_tokens = 0
    for item in reversed(uncompacted_messages):
        msg_tokens = _estimate_tokens(item["content"])
        if tail_count >= MIN_TAIL_MESSAGES and tail_tokens + msg_tokens > tail_budget:
            break
        tail_count += 1
        tail_tokens += msg_tokens

    split_index = len(uncompacted_messages) - tail_count
    if split_index <= 0:
        split_index = len(uncompacted_messages) - MIN_TAIL_MESSAGES

    to_compact = uncompacted_messages[:split_index]
    transcript_parts: list[str] = []
    if latest_compaction is not None:
        transcript_parts.append(f"Previous summary:\n{latest_compaction['summary']}")
    transcript_parts.append(
        "\n".join(f"{item['role'].capitalize()}: {item['content']}" for item in to_compact)
    )

    reply = await chat_completion(
        [
            {"role": "system", "content": COMPACTION_SYSTEM_PROMPT},
            {"role": "user", "content": "\n\n".join(transcript_parts)},
        ],
        think=False,
    )
    summary = reply.content.strip()
    through_message_id = to_compact[-1]["id"]
    created_at = utc_now()

    with get_connection() as conn:
        cursor = conn.execute(
            """
            INSERT INTO compactions (conversation_id, summary, through_message_id, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (conversation_id, summary, through_message_id, created_at),
        )
        compaction_id = cursor.lastrowid
        conn.execute(
            "UPDATE conversations SET updated_at = ? WHERE id = ?",
            (created_at, conversation_id),
        )

    return {
        "id": compaction_id,
        "summary": summary,
        "through_message_id": through_message_id,
        "created_at": created_at,
    }
