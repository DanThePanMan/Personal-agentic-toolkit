from collections.abc import AsyncIterator
import json
import logging
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Response, status
from fastapi.responses import StreamingResponse
import httpx
from pydantic import BaseModel, Field

from backend.agent.compaction import build_prompt_messages, compact_conversation
from backend.agent.ollama import chat_completion, get_context_window, stream_chat_completion
from backend.db import get_connection, load_active_context, utc_now

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/conversations", tags=["conversations"])

DEFAULT_TITLE = "New chat"
MAX_AUTO_TITLE_LEN = 50


class ConversationSummary(BaseModel):
    id: str
    title: str
    created_at: str
    updated_at: str


class MessageRecord(BaseModel):
    id: int
    role: Literal["user", "assistant"]
    content: str
    model: str | None = None
    token_count: int | None = None
    created_at: str


class CompactionRecord(BaseModel):
    id: int
    summary: str
    through_message_id: int
    created_at: str


class ConversationDetail(ConversationSummary):
    messages: list[MessageRecord]
    compactions: list[CompactionRecord]


class CreateConversationRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)


class RenameConversationRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)


class SendMessageRequest(BaseModel):
    message: str = Field(min_length=1, max_length=10_000)
    think: bool = False


class SendMessageResponse(BaseModel):
    conversation_id: str
    title: str
    user_message: MessageRecord
    assistant_message: MessageRecord
    model: str
    compaction: CompactionRecord | None = None
    warning: str | None = None


def _derive_title(message: str) -> str:
    single_line = " ".join(message.split())
    if len(single_line) <= MAX_AUTO_TITLE_LEN:
        return single_line or DEFAULT_TITLE
    return f"{single_line[: MAX_AUTO_TITLE_LEN - 1].rstrip()}…"


@router.get("", response_model=list[ConversationSummary])
async def list_conversations() -> list[ConversationSummary]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC"
        ).fetchall()
    return [ConversationSummary(**dict(row)) for row in rows]


@router.post("", response_model=ConversationSummary, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    request: CreateConversationRequest | None = None,
) -> ConversationSummary:
    conv_id = str(uuid4())
    title = (request.title.strip() if request and request.title else "") or DEFAULT_TITLE
    now = utc_now()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (conv_id, title, now, now),
        )
    return ConversationSummary(id=conv_id, title=title, created_at=now, updated_at=now)


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(conversation_id: str) -> ConversationDetail:
    with get_connection() as conn:
        conv = conn.execute(
            "SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()
        if conv is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")

        messages = conn.execute(
            """
            SELECT id, role, content, model, token_count, created_at
            FROM messages
            WHERE conversation_id = ?
            ORDER BY id ASC
            """,
            (conversation_id,),
        ).fetchall()
        compactions = conn.execute(
            """
            SELECT id, summary, through_message_id, created_at
            FROM compactions
            WHERE conversation_id = ?
            ORDER BY id ASC
            """,
            (conversation_id,),
        ).fetchall()

    return ConversationDetail(
        **dict(conv),
        messages=[MessageRecord(**dict(row)) for row in messages],
        compactions=[CompactionRecord(**dict(row)) for row in compactions],
    )


@router.patch("/{conversation_id}", response_model=ConversationSummary)
async def rename_conversation(
    conversation_id: str,
    request: RenameConversationRequest,
) -> ConversationSummary:
    title = request.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Title cannot be empty.")

    now = utc_now()
    with get_connection() as conn:
        cursor = conn.execute(
            "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
            (title, now, conversation_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        conv = conn.execute(
            "SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()

    return ConversationSummary(**dict(conv))


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conversation_id: str) -> Response:
    with get_connection() as conn:
        cursor = conn.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Conversation not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{conversation_id}/compact", response_model=CompactionRecord)
async def manual_compact(conversation_id: str) -> CompactionRecord:
    with get_connection() as conn:
        exists = conn.execute(
            "SELECT 1 FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()
    if exists is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    context_window = await get_context_window()
    try:
        compaction = await compact_conversation(
            conversation_id,
            context_window=context_window,
            force=True,
        )
    except httpx.HTTPError as exc:
        logger.warning("Manual compaction failed for %s: %s", conversation_id, exc)
        raise HTTPException(
            status_code=502,
            detail="Could not compact conversation. Check that Ollama is running.",
        ) from exc

    if compaction is None:
        raise HTTPException(status_code=400, detail="Not enough messages to compact yet.")
    return CompactionRecord(**compaction)


@router.post("/{conversation_id}/messages", response_model=SendMessageResponse)
async def send_message(
    conversation_id: str,
    request: SendMessageRequest,
) -> SendMessageResponse:
    with get_connection() as conn:
        conv = conn.execute(
            "SELECT id, title FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()
        if conv is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        has_messages = (
            conn.execute(
                "SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1",
                (conversation_id,),
            ).fetchone()
            is not None
        )

    context_window = await get_context_window()
    compaction_record: CompactionRecord | None = None
    warning: str | None = None

    try:
        compacted = await compact_conversation(
            conversation_id,
            context_window=context_window,
            incoming_text=request.message,
            force=False,
        )
        if compacted is not None:
            compaction_record = CompactionRecord(**compacted)
    except Exception as exc:
        logger.warning("Auto-compaction failed for %s: %s", conversation_id, exc)
        warning = "Auto-compaction failed; continuing with existing context."

    with get_connection() as conn:
        latest_compaction, uncompacted_messages = load_active_context(conn, conversation_id)

    prompt_messages = build_prompt_messages(
        uncompacted_messages=uncompacted_messages,
        latest_compaction=latest_compaction,
        new_user_message=request.message,
    )

    try:
        reply = await chat_completion(prompt_messages, think=request.think)
    except httpx.HTTPError as exc:
        logger.warning("Ollama chat failed for %s: %s", conversation_id, exc)
        raise HTTPException(
            status_code=502,
            detail="The local agent could not answer. Check that Ollama is running and the configured model is installed.",
        ) from exc

    user_time = utc_now()
    assistant_time = utc_now()
    next_title = conv["title"]
    if not has_messages and next_title == DEFAULT_TITLE:
        next_title = _derive_title(request.message)

    with get_connection() as conn:
        user_cursor = conn.execute(
            """
            INSERT INTO messages (conversation_id, role, content, model, token_count, created_at)
            VALUES (?, 'user', ?, NULL, NULL, ?)
            """,
            (conversation_id, request.message, user_time),
        )
        user_id = user_cursor.lastrowid

        assistant_cursor = conn.execute(
            """
            INSERT INTO messages (conversation_id, role, content, model, token_count, created_at)
            VALUES (?, 'assistant', ?, ?, ?, ?)
            """,
            (conversation_id, reply.content, reply.model, reply.token_count, assistant_time),
        )
        assistant_id = assistant_cursor.lastrowid

        conn.execute(
            "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
            (next_title, assistant_time, conversation_id),
        )

    return SendMessageResponse(
        conversation_id=conversation_id,
        title=next_title,
        user_message=MessageRecord(
            id=user_id,
            role="user",
            content=request.message,
            created_at=user_time,
        ),
        assistant_message=MessageRecord(
            id=assistant_id,
            role="assistant",
            content=reply.content,
            model=reply.model,
            token_count=reply.token_count,
            created_at=assistant_time,
        ),
        model=reply.model,
        compaction=compaction_record,
        warning=warning,
    )


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


@router.post("/{conversation_id}/messages/stream")
async def stream_message(
    conversation_id: str,
    request: SendMessageRequest,
) -> StreamingResponse:
    with get_connection() as conn:
        conv = conn.execute(
            "SELECT id, title FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()
        if conv is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        has_messages = (
            conn.execute(
                "SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1",
                (conversation_id,),
            ).fetchone()
            is not None
        )

    async def event_stream() -> AsyncIterator[str]:
        context_window = await get_context_window()
        compaction_record: CompactionRecord | None = None
        warning: str | None = None

        try:
            compacted = await compact_conversation(
                conversation_id,
                context_window=context_window,
                incoming_text=request.message,
                force=False,
            )
            if compacted is not None:
                compaction_record = CompactionRecord(**compacted)
        except Exception as exc:
            logger.warning("Auto-compaction failed for %s: %s", conversation_id, exc)
            warning = "Auto-compaction failed; continuing with existing context."

        with get_connection() as conn:
            latest_compaction, uncompacted_messages = load_active_context(conn, conversation_id)

        prompt_messages = build_prompt_messages(
            uncompacted_messages=uncompacted_messages,
            latest_compaction=latest_compaction,
            new_user_message=request.message,
        )

        content_parts: list[str] = []
        final_model = ""
        final_tokens: int | None = None

        try:
            async for chunk in stream_chat_completion(prompt_messages, think=request.think):
                if chunk.thinking:
                    yield _sse({"type": "thinking", "delta": chunk.thinking})
                if chunk.content:
                    content_parts.append(chunk.content)
                    yield _sse({"type": "content", "delta": chunk.content})
                if chunk.done:
                    final_model = chunk.model
                    final_tokens = chunk.token_count
        except httpx.HTTPError as exc:
            logger.warning("Ollama stream failed for %s: %s", conversation_id, exc)
            yield _sse(
                {
                    "type": "error",
                    "detail": "The local agent could not answer. Check that Ollama is running and the configured model is installed.",
                }
            )
            return

        full_content = "".join(content_parts)
        user_time = utc_now()
        assistant_time = utc_now()
        next_title = conv["title"]
        if not has_messages and next_title == DEFAULT_TITLE:
            next_title = _derive_title(request.message)

        with get_connection() as conn:
            user_cursor = conn.execute(
                """
                INSERT INTO messages (conversation_id, role, content, model, token_count, created_at)
                VALUES (?, 'user', ?, NULL, NULL, ?)
                """,
                (conversation_id, request.message, user_time),
            )
            user_id = user_cursor.lastrowid

            assistant_cursor = conn.execute(
                """
                INSERT INTO messages (conversation_id, role, content, model, token_count, created_at)
                VALUES (?, 'assistant', ?, ?, ?, ?)
                """,
                (conversation_id, full_content, final_model, final_tokens, assistant_time),
            )
            assistant_id = assistant_cursor.lastrowid

            conn.execute(
                "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
                (next_title, assistant_time, conversation_id),
            )

        result = SendMessageResponse(
            conversation_id=conversation_id,
            title=next_title,
            user_message=MessageRecord(
                id=user_id,
                role="user",
                content=request.message,
                created_at=user_time,
            ),
            assistant_message=MessageRecord(
                id=assistant_id,
                role="assistant",
                content=full_content,
                model=final_model,
                token_count=final_tokens,
                created_at=assistant_time,
            ),
            model=final_model,
            compaction=compaction_record,
            warning=warning,
        )
        yield _sse({"type": "done", "result": result.model_dump()})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
