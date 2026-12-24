/** Search and usage across everything the user has made. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { UI } from "./config";
import { jobPayload } from "./classic";
import { apiJson } from "./fastapi";
import { learnResult } from "./learn";
import { describe } from "@/studio/mcp/tools";
import { fail, ok } from "./shared";
import { documentPayload } from "./sources";
import { HostedVideos } from "./videos";

const USAGE_OUTPUT = z.looseObject({ storage_mode: z.string(), note: z.string() });

const SEARCH_OUTPUT = z.looseObject({
  results: z.array(z.looseObject({ id: z.string(), title: z.string(), url: z.string() })),
});

export function registerLibrary({ registerTool }: Pick<McpServer, "registerTool">, origin: string) {
  registerTool(
    "get_usage",
    {
      title: "Get usage",
      description: "Show remaining generation/token/storage quota for this connector identity.",
      outputSchema: USAGE_OUTPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const me = await apiJson<{
          usage: Record<string, unknown> | null;
          supabase_configured: boolean;
          storage_mode?: string;
        }>(origin, "/api/me");
        const local = me.storage_mode === "local";
        const mongo = me.storage_mode === "mongo";
        return ok({
          usage: me.usage,
          storage_mode: me.storage_mode || "local",
          supabase_configured: me.supabase_configured,
          note: mongo
            ? "Library and usage are in MongoDB Atlas. Video files stay on disk. Monthly quotas are off."
            : local || !me.supabase_configured
              ? "Jobs are saved in SQLite plus files on the server disk. Monthly quotas are off."
              : "Quota is shared by this connector identity, not by the ChatGPT/Claude account.",
        });
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "search",
    {
      title: "Search library",
      description: "Search this connector's videos, documents, podcasts, quizzes, and labs by title or prompt.",
      inputSchema: z.object({ query: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      outputSchema: SEARCH_OUTPUT,
    },
    async ({ query }) => {
      try {
        const q = query.trim().toLowerCase();
        const [jobs, docs] = await Promise.all([
          apiJson<{ jobs: Array<Record<string, unknown>> }>(origin, "/api/jobs?limit=50"),
          apiJson<{ documents: Array<Record<string, unknown>> }>(
            origin,
            "/api/documents?limit=50",
          ),
        ]);
        const results: Array<{ id: string; title: string; url: string }> = [];
        for (const job of jobs.jobs || []) {
          const title = String(job.title || job.prompt || job.job_id || "");
          const hay = `${title} ${job.prompt || ""} ${job.kind || ""}`.toLowerCase();
          if (!q || hay.includes(q)) {
            const jobId = String(job.job_id);
            const kind = String(job.kind || "");
            const learn =
              kind === "podcast" ||
              kind === "quiz" ||
              kind === "interactive" ||
              jobId.startsWith("pod_") ||
              jobId.startsWith("quiz_") ||
              jobId.startsWith("lab_");
            const studio = jobId.startsWith("vid_");
            results.push({
              id: learn ? `learn:${jobId}` : studio ? `video:${jobId}` : `job:${jobId}`,
              title: kind && kind !== "video" && !studio ? `${title} (${kind})` : title || jobId,
              url: learn ? `${origin}/learn?id=${encodeURIComponent(jobId)}` : studio ? `${origin}/studio/${jobId}` : `${origin}/library`,
            });
          }
        }
        for (const doc of docs.documents || []) {
          const title = String(doc.title || doc.source_filename || doc.doc_id || "");
          if (!q || title.toLowerCase().includes(q)) {
            results.push({
              id: `doc:${doc.doc_id}`,
              title,
              url: `${origin}/understand`,
            });
          }
        }
        return {
          structuredContent: { results: results.slice(0, 20) },
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ results: results.slice(0, 20) }),
            },
          ],
        };
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "fetch",
    {
      title: "Fetch library item",
      description: "Fetch a search result by id (video:<id>, job:<id>, doc:<id>, or learn:<id>).",
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      try {
        if (id.startsWith("learn:") || id.startsWith("pod_") || id.startsWith("quiz_") || id.startsWith("lab_")) {
          const learnId = id.startsWith("learn:") ? id.slice(6) : id;
          const item = await apiJson<Record<string, unknown>>(
            origin,
            `/api/learn/${encodeURIComponent(learnId)}`,
          );
          const kind = String(item.kind || "");
          const uri =
            kind === "podcast"
              ? UI.podcastPlayer
              : kind === "quiz"
                ? UI.quizRunner
                : UI.interactiveLab;
          return learnResult(origin, item, uri);
        }
        if (id.startsWith("video:") || id.startsWith("vid_")) {
          const state = await new HostedVideos(origin).read(id.replace(/^video:/, ""));
          return ok({ id: state.id, text: describe(state), document: state.report.spec, url: state.open ?? null });
        }
        if (id.startsWith("job:")) {
          const jobId = id.slice(4);
          const job = await apiJson<Record<string, unknown>>(
            origin,
            `/api/jobs/${encodeURIComponent(jobId)}`,
          );
          const payload = await jobPayload(origin, job);
          return {
            structuredContent: payload,
            content: [{ type: "text" as const, text: JSON.stringify(payload) }],
          };
        }
        const docId = id.startsWith("doc:") ? id.slice(4) : id;
        const detail = await apiJson<{
          doc_id: string;
          manifest: Parameters<typeof documentPayload>[1]["manifest"];
        }>(origin, `/api/documents/${encodeURIComponent(docId)}`);
        const payload = await documentPayload(origin, detail);
        return {
          structuredContent: payload,
          content: [{ type: "text" as const, text: JSON.stringify(payload) }],
        };
      } catch (err) {
        return fail(err);
      }
    },
  );
}
