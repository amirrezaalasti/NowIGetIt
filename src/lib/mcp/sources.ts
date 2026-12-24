/** Documents: turn files into notes and slides a video, quiz or podcast can use. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { UI, widgetMeta } from "./config";
import { apiJson, signedMediaUrl, startSse } from "./fastapi";
import { download, embedImages, fail, MAX_UPLOAD_BYTES, ok } from "./shared";

const ASK_ACTIONS = [
  "explain",
  "explain_figure",
  "comment",
  "simplify",
  "translate",
  "quiz",
  "deepen",
  "relate",
  "critique",
  "summarize_slide",
  "summarize_document",
  "outline_document",
  "extract_formula",
  "key_takeaways",
  "misconceptions",
  "turn_into_video_prompt",
  "freeform",
] as const;

const DOCUMENT_OUTPUT = z.looseObject({
  doc_id: z.string(),
  title: z.string(),
  status: z.string(),
  slide_count: z.number(),
  current_slide_id: z.string().nullable(),
  slides: z.array(z.looseObject({ id: z.string(), index: z.number(), title: z.string() })),
});

const DOCUMENT_LIST_OUTPUT = z.looseObject({ documents: z.array(z.looseObject({})) });

export async function documentPayload(
  origin: string,
  detail: {
    doc_id: string;
    manifest: {
      title?: string;
      status?: string;
      slides?: Array<{
        id: string;
        index: number;
        title?: string;
        html_url?: string | null;
        block_ids?: string[];
      }>;
      blocks?: Record<
        string,
        { id: string; slide_id: string; type?: string; text?: string; image_url?: string | null }
      >;
    };
  },
  currentSlideId?: string,
) {
  const blocks = detail.manifest.blocks || {};
  const slides = await Promise.all(
    (detail.manifest.slides || []).map(async (slide) => ({
      id: slide.id,
      index: slide.index,
      title: slide.title || `Slide ${slide.index + 1}`,
      html_url: slide.html_url
        ? await signedMediaUrl(origin, slide.html_url)
        : "",
      blocks: await Promise.all(
        (slide.block_ids || []).map(async (id) => {
          const block = blocks[id];
          const imagePath =
            typeof (block as { image_url?: string } | undefined)?.image_url === "string"
              ? (block as { image_url: string }).image_url
              : "";
          return {
            id,
            type: block?.type || "other",
            text: (block?.text || "").slice(0, 400),
            image_path: imagePath.includes("/file/") ? imagePath : "",
            image_url: imagePath.includes("/file/")
              ? await signedMediaUrl(origin, imagePath)
              : imagePath || "",
          };
        }),
      ),
    })),
  );
  return {
    doc_id: detail.doc_id,
    title: detail.manifest.title || "Document",
    status: detail.manifest.status || "ready",
    slide_count: slides.length,
    slides,
    current_slide_id: currentSlideId || slides[0]?.id || null,
    understand_url: `${origin}/understand`,
  };
}

async function documentResult(
  origin: string,
  detail: Parameters<typeof documentPayload>[1],
  currentSlideId?: string,
  extra?: Record<string, unknown>,
  textExtra?: string,
) {
  const doc = await documentPayload(origin, detail, currentSlideId);
  const slide =
    doc.slides.find((item) => item.id === currentSlideId) ||
    doc.slides.find((item) => item.id === doc.current_slide_id) ||
    doc.slides[0];
  const blocks = slide?.blocks || [];
  const wantedId = typeof extra?.block_id === "string" ? extra.block_id : "";
  const wanted = wantedId ? blocks.filter((block) => block.id === wantedId && block.image_path) : [];
  const figures = blocks.filter((block) => block.image_path);
  const paths = (wanted.length ? wanted : figures).map((block) => block.image_path);
  const images = await embedImages(origin, paths);
  const extras = { ...(extra || {}) };
  // The reply is already the text prefix — don't repeat it inside the digest.
  if (textExtra && extras.reply === textExtra) delete extras.reply;
  const digest = {
    doc_id: doc.doc_id,
    title: doc.title,
    status: doc.status,
    slide_count: doc.slide_count,
    current_slide_id: doc.current_slide_id,
    understand_url: doc.understand_url,
    ...extras,
    current_slide: slide
      ? {
          id: slide.id,
          index: slide.index,
          title: slide.title,
          html_url: slide.html_url,
          blocks: slide.blocks,
        }
      : null,
    // Ids and titles only — ask for a slide by id to get its blocks.
    slides: doc.slides.map((item) => ({
      id: item.id,
      index: item.index,
      title: item.title,
    })),
  };
  return ok({ ...doc, ...extra }, UI.slidesTutor, textExtra, images, digest);
}

/** Reading files into text, which every other server needs too. */
export function registerNotes({ registerTool }: Pick<McpServer, "registerTool">, origin: string) {
  registerTool(
    "extract_source",
    {
      title: "Extract source notes",
      description:
        "Read a PDF, deck, document or notes file into text. Pass the returned id to attach_sources for a video, or as source_doc_ids for a podcast, quiz or lab. Makes no slides, so it is quick. Use file_url or file_base64+filename.",
      inputSchema: z.object({
        file_url: z.string().url().optional(),
        file_base64: z.string().optional(),
        filename: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ file_url, file_base64, filename }) => {
      try {
        let bytes: Uint8Array;
        let name = filename || "notes.txt";
        if (file_url) {
          const file = await download(file_url);
          bytes = file.bytes;
          if (!filename && file.name) name = file.name;
        } else if (file_base64) {
          bytes = Buffer.from(file_base64, "base64");
        } else {
          return fail(
            new Error("Provide file_url or file_base64. A public HTTPS URL works best."),
          );
        }
        if (bytes.byteLength > MAX_UPLOAD_BYTES) {
          return fail(new Error("File is larger than 25 MB. Upload it on the website instead."));
        }
        const form = new FormData();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        form.append("file", new Blob([copy]), name);
        const extracted = await apiJson<{
          id: string;
          title: string;
          filename: string;
          char_count: number;
          preview?: string;
        }>(origin, "/api/source/extract", { method: "POST", body: form });
        return ok({
          ...extracted,
          next_step:
            `For a video: attach_sources with source_ids ["${extracted.id}"], then find_quote. For a podcast, quiz or lab: source_doc_ids ["${extracted.id}"].`,
        });
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "list_documents",
    {
      title: "List study documents",
      description: "List converted documents available to this connector.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: DOCUMENT_LIST_OUTPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit }) => {
      try {
        const data = await apiJson<{ documents: Array<Record<string, unknown>> }>(
          origin,
          `/api/documents?limit=${limit ?? 20}`,
        );
        return ok({
          documents: (data.documents || []).map((doc) => ({
            doc_id: doc.doc_id,
            title: doc.title,
            source_filename: doc.source_filename,
            status: doc.status,
            slide_count: doc.slide_count,
            created_at: doc.created_at,
          })),
        });
      } catch (err) {
        return fail(err);
      }
    },
  );
}

/** Files as study slides you can ask about. */
export function registerSlides({ registerTool }: Pick<McpServer, "registerTool">, origin: string) {
  registerTool(
    "upload_document",
    {
      title: "Upload document for slide study",
      description:
        "Convert a PDF/PPTX/DOCX (or similar) into interactive study slides. Pass file_url (public HTTPS) or file_base64+filename. If the user already uploaded on the website, use list_documents instead. Conversion continues in the background — poll get_document.",
      inputSchema: z.object({
        file_url: z.string().url().optional(),
        file_base64: z.string().optional(),
        filename: z.string().optional(),
      }),
      _meta: widgetMeta(UI.slidesTutor),
      outputSchema: DOCUMENT_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ file_url, file_base64, filename }) => {
      try {
        let bytes: Uint8Array;
        let name = filename || "document.pdf";
        if (file_url) {
          const file = await download(file_url);
          bytes = file.bytes;
          if (!filename && file.name) name = file.name;
        } else if (file_base64) {
          bytes = Buffer.from(file_base64, "base64");
        } else {
          return fail(
            new Error(
              "Provide file_url or file_base64. ChatGPT/Claude file pickers are limited — a public URL works best.",
            ),
          );
        }
        if (bytes.byteLength > MAX_UPLOAD_BYTES) {
          return fail(new Error("File is larger than 25 MB. Upload it on the website instead."));
        }
        const form = new FormData();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        form.append("file", new Blob([copy]), name);
        const started = await startSse(origin, "/api/documents/upload/stream", form, {}, {
          untilType: ["status", "slide_ready", "complete", "error"],
          timeoutMs: 25_000,
        });
        const docId = started.docId;
        if (!docId) return fail(new Error("Upload started but no doc_id was returned."));
        const detail = await apiJson<{
          doc_id: string;
          manifest: Parameters<typeof documentPayload>[1]["manifest"];
        }>(origin, `/api/documents/${encodeURIComponent(docId)}`);
        return documentResult(
          origin,
          detail,
          undefined,
          undefined,
          (detail.manifest.status || "ready") === "ready"
            ? "Document is ready. Use ask_document to explain, quiz, or deepen a slide/block. Show any figure images."
            : "Conversion is still running. Poll get_document until status is ready.",
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "get_document",
    {
      title: "Get study document",
      description:
        "Load slide titles, block ids, and signed slide HTML URLs (not full HTML). Use this to poll an in-progress upload.",
      inputSchema: z.object({
        doc_id: z.string().min(4),
        slide_id: z.string().optional(),
      }),
      _meta: widgetMeta(UI.slidesTutor),
      outputSchema: DOCUMENT_OUTPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ doc_id, slide_id }) => {
      try {
        const detail = await apiJson<{
          doc_id: string;
          manifest: Parameters<typeof documentPayload>[1]["manifest"];
        }>(origin, `/api/documents/${encodeURIComponent(doc_id)}`);
        return documentResult(origin, detail, slide_id);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "ask_document",
    {
      title: "Study a slide or block",
      description:
        "Run a Now I Get It study action on a slide or selected block: explain, quiz, simplify, deepen, translate, formulas, misconceptions, turn_into_video_prompt, or freeform follow-up.",
      inputSchema: z.object({
        doc_id: z.string().min(4),
        slide_id: z.string().min(1),
        block_id: z.string().optional(),
        action: z.enum(ASK_ACTIONS).optional(),
        message: z.string().max(4000).optional(),
        language: z.string().max(16).optional(),
        scope: z.enum(["slide", "document"]).optional(),
        conversation: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              content: z.string().min(1).max(20000),
            }),
          )
          .max(12)
          .optional(),
      }),
      _meta: widgetMeta(UI.slidesTutor),
      outputSchema: DOCUMENT_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({
      doc_id,
      slide_id,
      block_id,
      action,
      message,
      language,
      scope,
      conversation,
    }) => {
      try {
        const result = await apiJson<Record<string, unknown>>(
          origin,
          `/api/documents/${encodeURIComponent(doc_id)}/ask`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: action ?? "explain",
              slide_id,
              block_id: block_id || null,
              message: message || "",
              language: language || "en",
              scope: scope || "slide",
              conversation: conversation || [],
            }),
          },
        );
        const detail = await apiJson<{
          doc_id: string;
          manifest: Parameters<typeof documentPayload>[1]["manifest"];
        }>(origin, `/api/documents/${encodeURIComponent(doc_id)}`);
        return documentResult(
          origin,
          detail,
          slide_id,
          {
            action: result.action,
            reply: result.reply,
            video_prompt: result.video_prompt || null,
            block_id: result.block_id || block_id || null,
          },
          typeof result.reply === "string" ? String(result.reply) : undefined,
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
}
