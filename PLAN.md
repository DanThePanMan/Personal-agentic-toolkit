# LangGraph Search Assistant Plan

## Goal

Add a LangGraph workflow to the existing FastAPI chat backend.

The first version must keep the current desktop chat working. Later versions
can route current-information requests to SearXNG and return source links and
images.

## Current Request Path

```text
React chat screen
  -> Electron IPC
  -> FastAPI /api/v1/chat
  -> backend/agent/chat.py
  -> Ollama
  -> chat response
```

## Target Request Path

```text
React chat screen
  -> Electron IPC
  -> FastAPI /api/v1/chat
  -> LangGraph workflow
      -> Ollama
      -> SearXNG, when needed
  -> structured chat response
```

## LangGraph Package

```text
backend/agent/langgraph/
  state.py   # Temporary data for one graph run
  nodes.py   # Workflow steps
  tools.py   # External actions, such as SearXNG calls
  graph.py   # Nodes, edges, and compiled graph
```

## Phase 1: Learn the Smallest Graph

Build one graph with one node.

```text
START -> answer -> END
```

Tasks:

1. Add the LangGraph Python dependency.
2. Define state fields for `message`, `history`, `answer`, and `model`.
3. Move the existing Ollama call into an `answer` node.
4. Define the graph in `graph.py`.
5. Change the FastAPI chat route to invoke the graph.

Done when:

- The desktop app gives the same answers as before.
- The API response shape does not change.
- You can explain state, node, graph, and edge in this version.

## Phase 2: Add a Route Decision

Add a node that decides if a request needs external information.

```text
START -> classify
           -> answer -> END
           -> search placeholder -> answer -> END
```

Tasks:

1. Add `needs_search` to graph state.
2. Add a `classify` node.
3. Start with simple, predictable rules for testing.
4. Add a conditional edge after `classify`.
5. Use saved fake search results in the placeholder node.

Done when:

- A normal question takes the direct-answer path.
- A current-information question takes the search-placeholder path.
- You can inspect which path ran.

## Phase 3: Connect SearXNG

Replace the placeholder with a real web-search tool.

```text
START -> classify
           -> answer -> END
           -> plan search -> search web -> evaluate -> answer -> END
```

Tasks:

1. Choose and configure a SearXNG instance.
2. Add its base URL to `.env` and `.env.example`.
3. Add a `search_web` tool in `tools.py`.
4. Save normalized result fields in state: title, URL, snippet, and source.
5. Add an `evaluate` node that checks if sources answer the question.
6. Add source links to the API response and chat display.

Done when:

- The assistant uses real sources for current information.
- The response shows the sources it used.
- The agent does not claim unsupported facts.

## Phase 4: Add a Bounded Search-Refinement Loop

Use a loop only when the first search does not provide enough evidence.

```text
search web -> evaluate
                 -> answer -> END
                 -> refine query -> search web
```

Tasks:

1. Add `search_attempts`, `missing_facts`, and `refined_query` to state.
2. Limit searches to two or three attempts.
3. Add a conditional edge after `evaluate`.
4. When the limit is reached, write a careful answer that states what could not be verified.

Done when:

- The agent searches again only when needed.
- The graph always stops at the attempt limit.
- The final answer remains honest when evidence is weak.

## Phase 5: Add Image Search and Display

Add images only after text search and citations work.

Tasks:

1. Add an image-search tool that uses SearXNG.
2. Store image URL, thumbnail URL, title, source page URL, and license when available.
3. Extend the FastAPI response schema with image results.
4. Extend Electron shared TypeScript types.
5. Add image cards to the React chat screen.
6. Link each image to its original source page.

Done when:

- The assistant can return relevant image cards.
- The interface handles missing, invalid, and duplicate image URLs.
- Images do not replace source citations for factual claims.

## Engineering Rules

- Keep FastAPI HTTP handling in `backend/agent/chat.py`.
- Keep workflow logic in `backend/agent/langgraph/`.
- Keep external API calls in `tools.py`.
- Keep each node focused on one task.
- Use graph state for temporary work data, not long-term storage.
- Add persistence or a vector database only when a feature needs it.
- Test each phase before starting the next phase.
