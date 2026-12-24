/** Podcasts, quizzes and interactive labs. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { UI, widgetMeta } from "./config";
import { apiJson, signedMediaUrl } from "./fastapi";
import { fail, ok } from "./shared";

async function learnPayload(origin: string, item: Record<string, unknown>) {
  const payload = (item.payload || {}) as Record<string, unknown>;
  const urls = (item.urls || {}) as Record<string, string>;
  const kind = String(item.kind || payload.kind || "");
  const audioPath =
    (typeof payload.audio_url === "string" && payload.audio_url) || urls.audio || "";
  const audio_url = audioPath ? await signedMediaUrl(origin, audioPath) : "";
  return {
    id: String(item.id || payload.id || ""),
    kind,
    title: String(item.title || payload.title || "Untitled"),
    status: String(item.status || payload.status || "ready"),
    learn_url: `${origin}/learn?id=${encodeURIComponent(String(item.id || ""))}`,
    audio_url: audio_url || null,
    audio_skipped: Boolean(payload.audio_skipped),
    script: payload.script || null,
    takeaways: payload.takeaways || (payload.script as { takeaways?: string[] } | undefined)?.takeaways || [],
    paper: payload.paper || null,
    lesson: payload.lesson || null,
    duration_seconds: payload.duration_seconds ?? null,
  };
}

export async function learnResult(
  origin: string,
  item: Record<string, unknown>,
  widgetUri: string,
) {
  const data = await learnPayload(origin, item);
  const kind = data.kind;
  const digest: Record<string, unknown> = {
    id: data.id,
    kind,
    title: data.title,
    learn_url: data.learn_url,
    status: data.status,
  };
  if (kind === "podcast") {
    const script = (data.script || {}) as { chapters?: Array<{ id: string; title: string }>; tagline?: string };
    digest.tagline = script.tagline;
    digest.chapters = (script.chapters || []).map((c) => ({ id: c.id, title: c.title }));
    digest.audio_url = data.audio_url;
    digest.takeaways = data.takeaways;
  }
  if (kind === "quiz") {
    const paper = (data.paper || {}) as { questions?: Array<{ id: string; prompt: string; type: string }>; intro?: string };
    digest.intro = paper.intro;
    digest.question_count = (paper.questions || []).length;
    digest.questions = (paper.questions || []).map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
    }));
  }
  if (kind === "interactive") {
    const lesson = (data.lesson || {}) as {
      core_question?: string;
      visual?: { kind?: string };
      parameters?: Array<{ id: string; label: string }>;
      phases?: Array<{ id: string; kind: string; title: string }>;
    };
    digest.core_question = lesson.core_question;
    digest.visual = lesson.visual?.kind;
    digest.parameters = lesson.parameters;
    digest.phases = lesson.phases;
  }
  return ok(data, widgetUri, undefined, undefined, digest);
}

export function registerLearn({ registerTool }: Pick<McpServer, "registerTool">, origin: string) {
  registerTool(
    "create_podcast",
    {
      title: "Create podcast",
      description:
        "Generate an educational podcast from a prompt and/or attached files (source_doc_ids from extract_source or upload_document). Teaching plan → conversational script → spoken audio.",
      inputSchema: z.object({
        prompt: z.string().max(8000).optional(),
        source_doc_ids: z.array(z.string().min(1)).max(6).optional(),
        audience: z.enum(["hs", "undergrad", "general"]).optional(),
        language: z.string().min(2).max(16).optional(),
        length_preset: z.enum(["short", "standard", "deep"]).optional(),
        style: z.enum(["dialogue", "solo"]).optional(),
        tts_voice: z.string().optional(),
        partner_voice: z.string().optional(),
      }),
      _meta: widgetMeta(UI.podcastPlayer),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const item = await apiJson<Record<string, unknown>>(origin, "/api/learn/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "podcast", ...args }),
        });
        return learnResult(origin, item, UI.podcastPlayer);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "create_quiz",
    {
      title: "Create quiz",
      description:
        "Generate a standalone quiz for a concept (or attached notes via source_doc_ids). Mixed questions. After the user answers, call grade_quiz.",
      inputSchema: z.object({
        prompt: z.string().max(8000).optional(),
        source_doc_ids: z.array(z.string().min(1)).max(6).optional(),
        audience: z.enum(["hs", "undergrad", "general"]).optional(),
        language: z.string().min(2).max(16).optional(),
        question_count: z.number().min(3).max(20).optional(),
        difficulty: z.enum(["easy", "medium", "hard", "mixed"]).optional(),
      }),
      _meta: widgetMeta(UI.quizRunner),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const item = await apiJson<Record<string, unknown>>(origin, "/api/learn/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "quiz", ...args }),
        });
        return learnResult(origin, item, UI.quizRunner);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "create_interactive",
    {
      title: "Create interactive lab",
      description:
        "Generate an interactive learning lab from a prompt and/or attached files (source_doc_ids). Live visualization with sliders and learning phases.",
      inputSchema: z.object({
        prompt: z.string().max(8000).optional(),
        source_doc_ids: z.array(z.string().min(1)).max(6).optional(),
        audience: z.enum(["hs", "undergrad", "general"]).optional(),
        language: z.string().min(2).max(16).optional(),
      }),
      _meta: widgetMeta(UI.interactiveLab),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const item = await apiJson<Record<string, unknown>>(origin, "/api/learn/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "interactive", ...args }),
        });
        return learnResult(origin, item, UI.interactiveLab);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "get_learn_item",
    {
      title: "Get learn item",
      description: "Load a podcast, quiz, or interactive lab by id (pod_…, quiz_…, lab_…).",
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      try {
        const item = await apiJson<Record<string, unknown>>(
          origin,
          `/api/learn/${encodeURIComponent(id)}`,
        );
        const kind = String(item.kind || "");
        const uri =
          kind === "podcast"
            ? UI.podcastPlayer
            : kind === "quiz"
              ? UI.quizRunner
              : UI.interactiveLab;
        return learnResult(origin, item, uri);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "grade_quiz",
    {
      title: "Grade quiz",
      description: "Score a quiz created with create_quiz. answers: [{question_id, answer}].",
      inputSchema: z.object({
        id: z.string(),
        answers: z.array(
          z.object({
            question_id: z.string(),
            answer: z.union([z.string(), z.number(), z.boolean()]).nullable(),
          }),
        ),
      }),
      _meta: widgetMeta(UI.quizRunner),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ id, answers }) => {
      try {
        const grade = await apiJson<Record<string, unknown>>(
          origin,
          `/api/learn/${encodeURIComponent(id)}/grade`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ answers }),
          },
        );
        const item = await apiJson<Record<string, unknown>>(
          origin,
          `/api/learn/${encodeURIComponent(id)}`,
        );
        const payload = await learnPayload(origin, item);
        return ok({ ...payload, grade }, UI.quizRunner);
      } catch (err) {
        return fail(err);
      }
    },
  );
}
