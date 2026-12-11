# NSAFEE — AI Model Selection & Governance

All generative AI and embedding operations are encapsulated in `server/src/ai/aiProvider.js`:
- **Primary Structured Generation Model:** `gemini-4-hydrogen` (`responseMimeType: 'application/json'`, `responseSchema`, plus strict Zod runtime validation) for Question Paper Generation, Advisory Descriptive Grading, AI Viva Examiner, and Citation-Grounded RAG Q&A.
- **Semantic Embedding Model:** `gemini-embedding-2` for dense vector indexing of uploaded PDF/DOCX/TXT academic chunks combined with lexical overlap scoring.
- **Explicit Availability & Auditability:** Missing `GEMINI_API_KEY` or disabled Admin toggle returns HTTP `503 AI_SERVICE_UNAVAILABLE`. Every invocation is logged in `AIInteraction` with latency and status.
- **Mandatory Human-in-the-Loop Controls:** AI-generated questions require Faculty approval before persistence; descriptive grading suggestions are strictly advisory until confirmed by Faculty; AI Viva scores require Faculty final review; RAG documents are scrubbed against prompt-injection directives.
