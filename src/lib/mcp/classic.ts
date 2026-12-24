/**
 * The first generator, which renders model-written Manim code. New videos use
 * Studio (videos.ts); this server stays for videos made before it.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { UI, widgetMeta } from "./config";
import { apiJson, signedMediaUrl, startSse } from "./fastapi";
import { embedImages, fail, ok } from "./shared";

const JOB_OUTPUT = z.looseObject({
  job_id: z.string(),
  title: z.string(),
  status: z.string(),
  next_step: z.string(),
  message: z.string(),
  error: z.string().nullable(),
  poll_again: z.boolean(),
  awaiting_user: z.boolean(),
  awaiting_render: z.boolean(),
  has_final_video: z.boolean(),
  video_url: z.string().nullable(),
  gif_url: z.string().nullable().optional(),
  scenes: z.array(z.looseObject({ id: z.string(), title: z.string() })),
});

const SCENE_OUTPUT = z.looseObject({
  job_id: z.string(),
  id: z.string(),
  title: z.string(),
  narration: z.string(),
  has_code: z.boolean(),
  code: z.string().nullable(),
});

const JOB_LIST_OUTPUT = z.looseObject({ jobs: z.array(z.looseObject({})) });

function sceneSummaries(
  plan: Record<string, unknown> | null | undefined,
  artifacts?: Array<Record<string, unknown>>,
) {
  const scenes = Array.isArray(plan?.scenes) ? (plan.scenes as Record<string, unknown>[]) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const art of artifacts || []) {
    const id = String(art.scene_id || "");
    if (id) byId.set(id, art);
  }
  return scenes.map((scene, i) => {
    const beats = Array.isArray(scene.beats)
      ? (scene.beats as Array<Record<string, unknown>>).map((beat) => ({
          visual_action: String(beat.visual_action || ""),
          narration: String(beat.narration || ""),
        }))
      : [];
    const narration =
      typeof scene.narration === "string" && scene.narration.trim()
        ? scene.narration
        : beats.map((b) => b.narration).filter(Boolean).join(" ");
    const id = String(scene.id || scene.scene_id || `scene_${i + 1}`);
    const art = byId.get(id) || {};
    const reviews = Array.isArray(art.vlm_reviews)
      ? (art.vlm_reviews as Array<Record<string, unknown>>)
      : [];
    const lastReview = reviews.length ? reviews[reviews.length - 1] : null;
    const previewPath =
      (typeof lastReview?.frame_url === "string" && lastReview.frame_url) ||
      (typeof art.video_url === "string" ? null : null);
    return {
      id,
      title: String(scene.title || `Scene ${i + 1}`),
      duration_seconds: Number(scene.duration_seconds) || null,
      visual_description: typeof scene.visual_description === "string" ? scene.visual_description : "",
      narration,
      beats,
      has_code: typeof art.code_final === "string" && art.code_final.length > 40,
      visual_engine: scene.visual_engine === "movie" ? "movie" : "manim",
      clip_path: typeof art.video_url === "string" ? art.video_url : null,
      preview_path:
        typeof lastReview?.frame_url === "string" ? lastReview.frame_url : previewPath,
      vlm: lastReview
        ? {
            approved: Boolean(lastReview.approved),
            issues: Array.isArray(lastReview.issues)
              ? (lastReview.issues as unknown[]).map(String).slice(0, 8)
              : [],
            clarity_score:
              typeof lastReview.clarity_score === "number" ? lastReview.clarity_score : null,
          }
        : null,
    };
  });
}

function storyboardStop(payload: Record<string, unknown>): Record<string, unknown> {
  const options = (payload.options || {}) as Record<string, unknown>;
  const optionsConfirmed = Boolean(options.production_options_confirmed);
  return {
    ...payload,
    next_step: optionsConfirmed
      ? "present_storyboard_to_user"
      : "ask_production_options",
    poll_again: false,
    awaiting_user: true,
    do_not_call: [
      "render_video",
      "continue_video",
      "video_codegen_spec",
      "submit_scene_code",
      "list_jobs",
    ],
    ask_after_plan: optionsConfirmed
      ? []
      : [
          { id: "include_audio", question: "Spoken narration on or off?" },
          { id: "include_subtitles", question: "Burned-in subtitles on or off?" },
          { id: "tts_voice", question: "Which narrator voice?" },
        ],
  };
}

const PRODUCTION_OPTIONS_HINT =
  "Ask the user: (1) spoken narration on or off? (2) burned-in subtitles on or off? (3) which narrator voice? Then call update_video_options with those answers. Do not write Manim or render until that tool returns production_options_confirmed true.";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollJobUntilSettled(
  origin: string,
  jobId: string,
  timeoutMs = 150_000,
) {
  const deadline = Date.now() + timeoutMs;
  let job = await apiJson<Record<string, unknown>>(
    origin,
    `/api/jobs/${encodeURIComponent(jobId)}`,
  );
  let payload = await jobPayload(origin, job);
  while (Date.now() < deadline) {
    if (payload.has_final_video || payload.status === "complete") {
      return { payload, settled: true as const };
    }
    if (payload.status === "error" || payload.error) {
      return { payload, settled: true as const };
    }
    if (!payload.running && payload.status === "awaiting_plan") {
      return { payload, settled: false as const };
    }
    await sleep(6_000);
    job = await apiJson<Record<string, unknown>>(
      origin,
      `/api/jobs/${encodeURIComponent(jobId)}`,
    );
    payload = await jobPayload(origin, job);
  }
  return { payload, settled: false as const };
}

export async function jobPayload(origin: string, job: Record<string, unknown>) {
  const runtime = (job.runtime || {}) as Record<string, unknown>;
  const meta = (job.meta || {}) as Record<string, unknown>;
  const plan = (job.scene_plan || {}) as Record<string, unknown>;
  const settings = (meta.settings || {}) as Record<string, unknown>;
  const status = String(runtime.status || meta.status || "unknown");
  const error =
    typeof runtime.error === "string" && runtime.error.trim() ? runtime.error : null;
  const videoPath =
    (typeof job.final_video_url === "string" && job.final_video_url) ||
    (runtime.has_final_video ? `/api/jobs/${job.job_id}/file/final.mp4` : null);
  const video_url = videoPath ? await signedMediaUrl(origin, videoPath) : "";
  const gifPath =
    (typeof job.gif_url === "string" && job.gif_url) ||
    (typeof (job.urls as Record<string, unknown> | undefined)?.final_gif === "string"
      ? String((job.urls as Record<string, unknown>).final_gif)
      : null);
  const gif_url = gifPath ? await signedMediaUrl(origin, gifPath) : "";
  const awaiting =
    status === "awaiting_plan" ||
    Boolean((job.result as Record<string, unknown> | undefined)?.awaiting_plan_confirm);
  const running = Boolean(runtime.running) || status === "running";
  const done = status === "complete" || Boolean(video_url);
  const failed = Boolean(error) || status === "error";
  const optionsConfirmed = Boolean(settings.production_options_confirmed);
  const includeAudio =
    typeof settings.include_audio === "boolean" ? settings.include_audio : null;
  const includeSubtitles =
    typeof settings.include_subtitles === "boolean" ? settings.include_subtitles : null;
  const rawScenes = sceneSummaries(
    plan,
    Array.isArray(job.scenes) ? (job.scenes as Array<Record<string, unknown>>) : [],
  );
  const manimScenes = rawScenes.filter((scene) => scene.visual_engine !== "movie");
  const codedCount = manimScenes.filter((scene) => scene.has_code).length;
  const totalScenes = rawScenes.length;
  const manimTotal = manimScenes.length;
  const allCoded = totalScenes > 0 && manimScenes.every((scene) => scene.has_code);
  const writingCode =
    manimTotal > 0 &&
    codedCount > 0 &&
    !allCoded &&
    !running &&
    !done &&
    !failed &&
    !awaiting;
  const readyToRender =
    (status === "awaiting_render" || allCoded) &&
    allCoded &&
    !running &&
    !done &&
    !failed &&
    !awaiting;
  let message: string;
  let next_step: string;
  const do_not_call: string[] = [];
  if (failed) {
    message =
      `Render failed: ${error || "unknown error"}. If this is a Manim error, fix that scene with submit_scene_code, then call render_video once. Do not retry the same call unchanged.`;
    next_step = "fix_and_rerender";
  } else if (awaiting && !optionsConfirmed) {
    message =
      "STOP. Show the numbered storyboard (title + narration per scene). Then ask whether they want spoken audio, burned-in subtitles, and which voice. Call update_video_options with their answers. Do not write Manim or render until production_options_confirmed is true.";
    next_step = "ask_production_options";
  } else if (awaiting) {
    message =
      manimTotal === 0 && totalScenes > 0
        ? "STOP. Show the numbered storyboard. After they approve, call render_video with user_confirmed true — cinematic movie scenes are filmed server-side. Do not write Manim."
        : manimTotal < totalScenes
          ? "STOP. Show the numbered storyboard. After approval, write Manim only for visual_engine=manim scenes (video_codegen_spec + submit_scene_code). Movie scenes are filmed at render_video. Do not render yet."
          : "STOP. Show the numbered storyboard to the user (title + narration per scene) and wait for approval or edit requests. They can change any scene with update_scene, or you can rewrite the plan with revise_plan / edit_storyboard. Do not render or write Manim yet.";
    next_step = "present_storyboard_to_user";
  } else if (writingCode) {
    message =
      `Writing diagram scenes: ${codedCount} of ${manimTotal} Manim scenes have code. LOOK AT THE PREVIEW IMAGE for the scene you just saved. Then video_codegen_spec + submit_scene_code for the next missing Manim scene. Movie scenes are filmed at render_video.`;
    next_step = "write_next_scene";
    do_not_call.push("render_video", "continue_video");
  } else if (readyToRender) {
    message =
      "All scene code is saved. Show the latest previews, then call render_video with user_confirmed true, then poll get_job if poll_again is true.";
    next_step = "call_render_video";
  } else if (done) {
    const markCount = Array.isArray(job.video_marks) ? job.video_marks.length : 0;
    message =
      markCount > 0
        ? `Video is ready. The learner marked ${markCount} frame(s) with comments. Call list_video_marks to see the screenshots and metadata, then retouch_scene with that comment, timestamp, and comment_id.`
        : gif_url
          ? "Clip is ready. Show video_url (looping) and gif_url (shareable GIF) to the user."
          : "Video is ready. Show video_url and the scene preview images to the user. They can still retouch a scene, mark a frame on the video, or change narration.";
    next_step = markCount > 0 ? "apply_video_marks" : "show_video";
  } else if (running) {
    message = "Still rendering. Wait poll_after_seconds, then call get_job with the same job_id. Do not start a new job.";
    next_step = "poll_get_job";
  } else if (status === "interrupted") {
    message =
      "Generation stopped mid-render. Call render_video once with user_confirmed true to resume. If it fails again, wait — do not keep retrying the same call.";
    next_step = "call_render_video";
  } else {
    message = "Job is not finished. Call get_job again or fix scene code if render failed.";
    next_step = "poll_get_job";
  }
  const scenes = await Promise.all(
    rawScenes.map(async (scene) => ({
      ...scene,
      preview_url: scene.preview_path
        ? await signedMediaUrl(origin, scene.preview_path)
        : "",
      clip_url: scene.clip_path ? await signedMediaUrl(origin, scene.clip_path) : "",
      preview_path: undefined,
      clip_path: undefined,
    })),
  );
  const result = (job.result || {}) as Record<string, unknown>;
  const resultScenes = Array.isArray(result.scenes)
    ? (result.scenes as Array<Record<string, unknown>>).map((item) => ({
        id: String(item.id || item.scene_id || ""),
        title: String(item.title || ""),
        approved: item.vlm_approved ?? item.approved ?? null,
        frame_url: typeof item.frame_url === "string" ? item.frame_url : null,
      }))
    : [];
  return {
    job_id: String(job.job_id || ""),
    title: String(plan.title || meta.title || "Untitled"),
    status,
    running,
    error,
    awaiting_plan: awaiting,
    awaiting_user: awaiting,
    awaiting_render: readyToRender,
    poll_again: running && !done && !failed,
    poll_after_seconds: running ? 8 : 0,
    next_step,
    message,
    do_not_call: do_not_call.length ? do_not_call : undefined,
    codegen_progress: {
      saved: codedCount,
      total: totalScenes,
    },
    prompt: typeof meta.prompt === "string" ? meta.prompt : null,
    concept_summary: typeof plan.concept_summary === "string" ? plan.concept_summary : null,
    options: {
      tts_voice: typeof settings.tts_voice === "string" ? settings.tts_voice : null,
      language: typeof settings.language === "string" ? settings.language : "en",
      include_audio: includeAudio,
      include_subtitles: includeSubtitles,
      production_options_confirmed: optionsConfirmed,
      length_preset: typeof settings.length_preset === "string" ? settings.length_preset : null,
    },
    ask_after_plan: optionsConfirmed
      ? []
      : awaiting
        ? settings.length_preset === "clip"
          ? [
              {
                id: "include_audio",
                question: "GIF clips are usually silent so they loop cleanly. Spoken narration on or off?",
              },
              { id: "include_subtitles", question: "Burned-in subtitles on or off? Usually off for a GIF." },
              { id: "tts_voice", question: "Which narrator voice? Skip if audio is off." },
            ]
          : [
              { id: "include_audio", question: "Spoken narration on or off?" },
              { id: "include_subtitles", question: "Burned-in subtitles on or off?" },
              { id: "tts_voice", question: "Which narrator voice?" },
            ]
        : [],
    scenes,
    results: resultScenes,
    video_url: video_url || null,
    gif_url: gif_url || null,
    library_url: `${origin}/library`,
    has_final_video: Boolean(runtime.has_final_video || video_url),
    video_marks: Array.isArray(job.video_marks)
      ? (job.video_marks as Array<Record<string, unknown>>).map((mark) => ({
          id: String(mark.id || ""),
          scene_id: String(mark.scene_id || ""),
          scene_title: typeof mark.scene_title === "string" ? mark.scene_title : null,
          comment: String(mark.comment || ""),
          timestamp: typeof mark.timestamp === "number" ? mark.timestamp : null,
          global_timestamp:
            typeof mark.global_timestamp === "number" ? mark.global_timestamp : null,
          frame_url: typeof mark.frame_url === "string" ? mark.frame_url : null,
        }))
      : [],
    editable: true,
    edit_tools: [
      "update_scene",
      "edit_storyboard",
      "revise_plan",
      "update_video_options",
      "get_scene",
      "submit_scene_code",
      "list_video_marks",
      "retouch_scene",
    ],
  };
}

/**
 * What goes in the text block. Structured content still carries everything; this
 * drops what the model does not need for the turn it is on — scene narration
 * while a render is in flight, review details before a clip exists.
 */
function jobDigest(payload: Record<string, unknown>): Record<string, unknown> {
  const scenes = Array.isArray(payload.scenes)
    ? (payload.scenes as Array<Record<string, unknown>>)
    : [];
  const polling = Boolean(payload.poll_again);
  const awaitingUser = Boolean(payload.awaiting_user);
  const writing = payload.next_step === "write_next_scene";
  const progress = (payload.codegen_progress || {}) as Record<string, unknown>;
  return {
    job_id: payload.job_id,
    title: payload.title,
    status: payload.status,
    next_step: payload.next_step,
    message: payload.message,
    error: payload.error ?? null,
    awaiting_user: awaitingUser,
    awaiting_render: Boolean(payload.awaiting_render),
    poll_again: polling,
    poll_after_seconds: payload.poll_after_seconds ?? 0,
    do_not_call: payload.do_not_call,
    ask_after_plan: payload.ask_after_plan,
    options: payload.options,
    video_url: payload.video_url ?? null,
    gif_url: payload.gif_url ?? null,
    has_final_video: Boolean(payload.has_final_video),
    library_url: payload.library_url,
    video_marks: Array.isArray(payload.video_marks) ? payload.video_marks : [],
    current_scene_id: payload.current_scene_id,
    codegen_progress: {
      saved: Number(progress.saved) || 0,
      total: Number(progress.total) || scenes.length,
    },
    scenes: scenes.map((scene, i) => {
      const base = {
        id: String(scene.id || `scene_${i + 1}`),
        title: String(scene.title || `Scene ${i + 1}`),
        has_code: Boolean(scene.has_code),
      };
      // Mid-render polls repeat every 8s and nothing per-scene has changed.
      if (polling && !writing) {
        return {
          ...base,
          preview_url: scene.preview_url || "",
        };
      }
      // The storyboard turn is the one where narration has to be read out loud.
      if (awaitingUser) {
        return {
          ...base,
          duration_seconds: scene.duration_seconds ?? null,
          narration: String(scene.narration || ""),
        };
      }
      return {
        ...base,
        visual_description: String(scene.visual_description || ""),
        narration: writing ? "" : String(scene.narration || ""),
        preview_url: scene.preview_url || "",
        clip_url: scene.clip_url || "",
        vlm: scene.vlm ?? null,
      };
    }),
  };
}

function sceneFramePaths(
  job: Record<string, unknown>,
  onlyIds?: string[],
): Array<string | null> {
  const wanted = onlyIds ? new Set(onlyIds) : null;
  const arts = Array.isArray(job.scenes)
    ? (job.scenes as Array<Record<string, unknown>>)
    : [];
  const paths: Array<string | null> = [];
  for (const art of arts) {
    const id = String(art.scene_id || "");
    if (wanted && !wanted.has(id)) continue;
    const reviews = Array.isArray(art.vlm_reviews)
      ? (art.vlm_reviews as Array<Record<string, unknown>>)
      : [];
    const last = reviews.length ? reviews[reviews.length - 1] : null;
    paths.push(typeof last?.frame_url === "string" ? last.frame_url : null);
  }
  return paths;
}

async function jobResult(origin: string, job: Record<string, unknown>, extraText?: string) {
  const payload = await jobPayload(origin, job);
  const frames = sceneFramePaths(job);
  // While polling, send the newest still so the user sees scenes appear.
  const images = await embedImages(
    origin,
    payload.poll_again ? frames.filter(Boolean).slice(-1) : frames,
  );
  const widget = payload.has_final_video ? UI.videoPlayer : UI.jobProgress;
  const text =
    extraText ||
    (payload.has_final_video
      ? "Video is ready. Show video_url and the preview images."
      : payload.message);
  return ok(payload, widget, text, images, jobDigest(payload));
}

export function registerClassic({ registerTool }: Pick<McpServer, "registerTool">, origin: string) {
  registerTool(
    "video_planning_spec",
    {
      title: "Video planning spec",
      description:
        "Return the ScenePlan JSON schema. Next: YOU write the plan as a JSON object, then call create_video with a `plan` argument (not inside prompt). For a looping GIF use length_preset clip (1–2 scenes, ~12s).",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const spec = await apiJson<Record<string, unknown>>(origin, "/api/video/planning-spec");
        return ok(
          spec,
          undefined,
          "Write ScenePlan JSON, then call create_video with arguments { prompt, plan } where plan is the object — never a string inside prompt.",
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "create_video",
    {
      title: "Submit video storyboard",
      description:
        "Save YOUR ScenePlan. `plan` is a required JSON object argument (title, concept_summary, scenes[] with beats). Do not put JSON inside prompt. Do not choose voice, audio, or subtitles here. After this tool returns, STOP, show the storyboard, and ask the user those production options. Wait for approval. Do not call render_video yet. Use length_preset `clip` for a looping ~12s GIF (1–2 scenes); short/standard/deep are lecture videos.",
      inputSchema: z.object({
        prompt: z.string().min(3).max(8000).describe("Short user request, e.g. explain backpropagation"),
        plan: z
          .object({
            title: z.string().min(1),
            concept_summary: z.string().min(1),
            style_notes: z.string().optional(),
            visual_identity: z.string().optional(),
            recurring_elements: z.array(z.string()).optional(),
            palette: z.record(z.string(), z.string()).optional(),
            scenes: z
              .array(
                z.object({
                  id: z.string().min(1),
                  title: z.string().min(1),
                  duration_seconds: z.number().optional(),
                  visual_description: z.string().optional(),
                  camera_notes: z.string().optional(),
                  visual_device: z.string().optional(),
                  visual_engine: z.enum(["manim", "movie"]).optional(),
                  beats: z
                    .array(
                      z.object({
                        visual_action: z.string().min(1),
                        narration: z.string().min(1),
                      }),
                    )
                    .optional(),
                  narration: z.string().optional(),
                  animation_beats: z.array(z.string()).optional(),
                }),
              )
              .min(1),
          })
          .describe("ScenePlan object. Required. Not a string. Not inside prompt."),
        length_preset: z
          .enum(["clip", "short", "standard", "deep"])
          .optional()
          .describe(
            "clip = looping ~12s GIF (1–2 scenes). short ≈ 60s, standard ≈ 90s, deep ≈ 3 min.",
          ),
        audience: z.enum(["hs", "undergrad", "general"]).optional(),
        language: z.string().min(2).max(16).optional(),
        visual_engine: z
          .enum(["auto", "manim", "movie"])
          .optional()
          .describe(
            "auto = Manim for diagrams, cinematic movie shots for real-world scenes. manim = diagrams only. movie = illustrated cinematic shots (no Manim).",
          ),
        source_doc_ids: z
          .array(z.string().min(1))
          .max(6)
          .optional()
          .describe("IDs from extract_source, upload_document, or list_documents"),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ prompt, plan, length_preset, audience, language, visual_engine, source_doc_ids }) => {
      try {
        const started = await startSse(
          origin,
          "/api/generate/stream",
          JSON.stringify({
            prompt,
            source_doc_ids: source_doc_ids ?? [],
            resolution: "720p",
            skip_render: false,
            length_preset: length_preset ?? "standard",
            scene_pacing: "balanced",
            audience: audience ?? "general",
            language: language ?? "en",
            visual_engine: visual_engine ?? "auto",
            plan_only: true,
            scene_plan: plan,
          }),
          { "Content-Type": "application/json" },
          {
            untilType: ["plan_ready", "plan", "error"],
            timeoutMs: 30_000,
          },
        );
        const jobId = started.jobId;
        if (!jobId) return fail(new Error("Video job did not start (no job_id)."));
        const job = await apiJson<Record<string, unknown>>(origin, `/api/jobs/${jobId}`);
        const payload = storyboardStop(await jobPayload(origin, job));
        return ok(
          payload,
          UI.jobProgress,
          "STOP AND SHOW THE USER THIS STORYBOARD. Numbered scenes with titles and narration. Then ask whether they want spoken audio, burned-in subtitles, and which voice. Call update_video_options with their answers. Do not render, do not write Manim, do not list_jobs until they reply.",
          undefined,
          jobDigest(payload),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "video_codegen_spec",
    {
      title: "Manim codegen spec",
      description:
        "Only after the user approved the storyboard AND you saved their audio/subtitle/voice choices with update_video_options. For Manim scenes: returns Python rules (system + hard_rules + beat timeline). Follow that house template: import manim_fonts/manim_visuals; apply_scene_style(self) first; scene_title + play_scene_title; formula_panel for equations; type-scale constants only; Text/body_text only — never MathTex; FadeIn for non-title text; no caption_bar/hold_for (host burns subtitles). For movie scenes: returns a cinematic shot-list schema (JSON, not Manim). Write the scene, then submit_scene_code. After submit, describe the preview image before the next scene.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        scene_id: z.string().min(1).describe("e.g. scene_1"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ job_id, scene_id }) => {
      try {
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const preview = await jobPayload(origin, job);
        if (!preview.options.production_options_confirmed) {
          return fail(new Error(PRODUCTION_OPTIONS_HINT));
        }
        const spec = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}/scenes/${encodeURIComponent(scene_id)}/codegen-spec`,
        );
        return ok(
          spec,
          undefined,
          "Follow the returned system/hard_rules house template (manim_fonts + manim_visuals). Write one complete Manim Community Scene file, then call submit_scene_code. Show and describe the preview image before the next scene.",
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "submit_scene_code",
    {
      title: "Submit scene Manim code",
      description:
        "Save Manim for one scene (must follow the house template from video_codegen_spec: manim_fonts/manim_visuals, apply_scene_style, scene_title, Text only). Returns a last-frame preview image — you MUST look at it, tell the user what the frame shows in 1-2 sentences, then continue. Repeat until every scene has code. Do not submit the next scene until you have described this preview. Then render_video with user_confirmed true.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        scene_id: z.string().min(1),
        code: z
          .string()
          .min(40)
          .max(120_000)
          .describe("Complete Python source: from manim import * and a Scene subclass."),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ job_id, scene_id, code }) => {
      try {
        const previewJob = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const preview = await jobPayload(origin, previewJob);
        if (!preview.options.production_options_confirmed) {
          return fail(new Error(PRODUCTION_OPTIONS_HINT));
        }
        const saved = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}/scenes/${encodeURIComponent(scene_id)}/code`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code }),
          },
        );
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = await jobPayload(origin, job);
        const ready = Boolean(saved.ready_to_render);
        const previewPath =
          typeof saved.preview_path === "string" ? saved.preview_path : null;
        const images = await embedImages(origin, [previewPath]);
        const issues = [
          ...(Array.isArray(saved.layout_issues) ? saved.layout_issues.map(String) : []),
          ...(Array.isArray(saved.lint_warnings) ? saved.lint_warnings.map(String) : []),
        ].slice(0, 6);
        const issueText = issues.length ? ` Issues to mention: ${issues.join("; ")}.` : "";
        const nextMissing = Array.isArray(saved.scenes_missing_code)
          ? String(saved.scenes_missing_code[0] || "")
          : "";
        const savedCount = Number(saved.saved_count) || 0;
        const total = Number(saved.total_scenes) || payload.scenes.length;
        const merged = {
          ...payload,
          ...saved,
          current_scene_id: scene_id,
          awaiting_render: ready,
        };
        const hasPreview = images.length > 0;
        const look = hasPreview
          ? "LOOK AT THE PREVIEW IMAGE. Write 1-2 sentences to the user about what the frame shows."
          : "No preview frame yet — tell the user the scene is saved and what it is supposed to show.";
        return ok(
          merged,
          UI.jobProgress,
          ready
            ? `Saved ${scene_id} (${savedCount}/${total}). ${look}${issueText} Then call render_video with user_confirmed true.`
            : `Saved ${scene_id} (${savedCount}/${total}). ${look}${issueText} Then video_codegen_spec + submit_scene_code for ${nextMissing || "the next scene"}. Do not render yet. Do not submit another scene until you have said something about this scene to the user.`,
          images,
          jobDigest(merged),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  async function startHostRender(job_id: string) {
    await startSse(
      origin,
      `/api/jobs/${encodeURIComponent(job_id)}/continue/stream`,
      JSON.stringify({
        resolution: "720p",
        skip_render: false,
        skip_codegen: true,
        skip_vlm: true,
      }),
      { "Content-Type": "application/json" },
      { untilType: ["status", "error", "complete"], timeoutMs: 25_000 },
    );
    const waited = await pollJobUntilSettled(origin, job_id);
    const job = await apiJson<Record<string, unknown>>(
      origin,
      `/api/jobs/${encodeURIComponent(job_id)}`,
    );
    if (waited.payload.error || waited.payload.status === "error") {
      return fail(
        new Error(
          String(
            waited.payload.error ||
              "Render failed with no details. Do not retry the same call unchanged — inspect the error, fix scene code if needed, then call render_video once.",
          ),
        ),
      );
    }
    if (waited.payload.has_final_video) {
      return jobResult(
        origin,
        job,
        "Video is ready. Play the video and show the scene preview images.",
      );
    }
    if (waited.payload.poll_again) {
      const payload = { ...(await jobPayload(origin, job)), poll_again: true, poll_after_seconds: 8 };
      return ok(
        payload,
        UI.jobProgress,
        "Still rendering. Wait 8 seconds, then call get_job with this same job_id. Do not start a new job.",
        undefined,
        jobDigest(payload),
      );
    }
    if (waited.payload.status === "awaiting_render") {
      return jobResult(
        origin,
        job,
        "Code is saved but render has not started. Call render_video with user_confirmed true.",
      );
    }
    return jobResult(origin, job);
  }

  registerTool(
    "render_video",
    {
      title: "Render video",
      description:
        "Render ONLY after (1) the user approved the storyboard, (2) update_video_options saved audio/subtitles/voice, and (3) every scene has submit_scene_code. You MUST pass user_confirmed=true. This waits on the worker; if poll_again, keep calling get_job.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        user_confirmed: z
          .boolean()
          .describe("Must be true. Confirms the user already approved the storyboard in chat."),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ job_id, user_confirmed }) => {
      try {
        if (user_confirmed !== true) {
          return fail(
            new Error(
              "user_confirmed must be true. First show the storyboard, wait for the user to approve, save production options with update_video_options, submit Manim for every scene, then call render_video again.",
            ),
          );
        }
        const previewJob = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const preview = await jobPayload(origin, previewJob);
        if (!preview.options.production_options_confirmed) {
          return fail(new Error(PRODUCTION_OPTIONS_HINT));
        }
        return await startHostRender(job_id);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "continue_video",
    {
      title: "Continue video render",
      description:
        "Alias of render_video. Do not call until the user approved the storyboard and all scene code is submitted. Pass user_confirmed true. Prefer render_video.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        user_confirmed: z.boolean().optional(),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ job_id, user_confirmed }) => {
      try {
        if (user_confirmed !== true) {
          return fail(
            new Error(
              "The user has not confirmed. Show the storyboard, save audio/subtitles/voice with update_video_options, wait for approval, then submit_scene_code for every scene, then render_video with user_confirmed true.",
            ),
          );
        }
        const previewJob = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const preview = await jobPayload(origin, previewJob);
        if (!preview.options.production_options_confirmed) {
          return fail(new Error(PRODUCTION_OPTIONS_HINT));
        }
        return await startHostRender(job_id);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "revise_plan",
    {
      title: "Replace storyboard",
      description:
        "Replace the storyboard after the user asked for edits. Pass the full plan object (not instructions). Then STOP and show the new storyboard; wait for approval.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        plan: z
          .object({
            title: z.string().min(1),
            concept_summary: z.string().min(1),
            scenes: z.array(z.record(z.string(), z.unknown())).min(1),
          })
          .describe("Full ScenePlan JSON object. There is no instructions field."),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ job_id, plan }) => {
      try {
        await apiJson(origin, `/api/jobs/${encodeURIComponent(job_id)}/plan`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan }),
        });
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = storyboardStop(await jobPayload(origin, job));
        return ok(
          payload,
          UI.jobProgress,
          "STOP. Show the updated storyboard to the user and wait for approval. They can still change any scene. Do not render yet.",
          undefined,
          jobDigest(payload),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "edit_storyboard",
    {
      title: "Edit storyboard from instructions",
      description:
        "Apply the user's requested storyboard changes in plain English (add/remove/rewrite scenes, change narration). Then STOP and show the new storyboard.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        instructions: z
          .string()
          .min(2)
          .max(2000)
          .describe("What the user wants changed, in their own words."),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ job_id, instructions }) => {
      try {
        await apiJson(origin, `/api/jobs/${encodeURIComponent(job_id)}/plan/revise`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instructions }),
        });
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = storyboardStop(await jobPayload(origin, job));
        return ok(
          payload,
          UI.jobProgress,
          "STOP. Show the revised storyboard and wait for approval. Do not render yet.",
          undefined,
          jobDigest(payload),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "update_scene",
    {
      title: "Edit one scene",
      description:
        "Change one scene's title, narration, visuals, or beats without rewriting the whole plan. Use this when the user wants to tweak a specific scene.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        scene_id: z.string().min(1),
        title: z.string().min(1).max(200).optional(),
        narration: z.string().min(1).max(8000).optional(),
        visual_description: z.string().max(4000).optional(),
        duration_seconds: z.number().min(2).max(120).optional(),
        visual_device: z.string().max(200).optional(),
        visual_engine: z.enum(["manim", "movie"]).optional(),
        camera_notes: z.string().max(2000).optional(),
        beats: z
          .array(
            z.object({
              visual_action: z.string().min(1),
              narration: z.string().min(1),
            }),
          )
          .optional(),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ job_id, scene_id, ...patch }) => {
      try {
        const body = Object.fromEntries(
          Object.entries(patch).filter(([, value]) => value !== undefined),
        );
        if (Object.keys(body).length === 0) {
          return fail(new Error("Provide at least one field to change on this scene."));
        }
        await apiJson(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}/scenes/${encodeURIComponent(scene_id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = storyboardStop(await jobPayload(origin, job));
        return ok(
          payload,
          UI.jobProgress,
          `Updated ${scene_id}. Show the new storyboard and wait — do not render until they approve.`,
          undefined,
          jobDigest(payload),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "update_video_options",
    {
      title: "Save audio, subtitles, voice",
      description:
        "Required after the storyboard. Record the user's choices: spoken audio on/off, burned-in subtitles on/off, and narrator voice. Call this before video_codegen_spec or render_video. Do not invent defaults — ask first.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        include_audio: z
          .boolean()
          .describe("User's choice: spoken narration on or off."),
        include_subtitles: z
          .boolean()
          .describe("User's choice: burned-in subtitles on or off."),
        tts_voice: z.string().min(1).max(64).optional().describe("Narrator voice the user picked."),
        language: z.string().min(2).max(16).optional(),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ job_id, tts_voice, language, include_audio, include_subtitles }) => {
      try {
        await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}/settings`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tts_voice,
              language,
              include_audio,
              include_subtitles,
            }),
          },
        );
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = storyboardStop(await jobPayload(origin, job));
        return ok(
          payload,
          UI.jobProgress,
          "Production options saved. Show the storyboard, wait for them to approve the plan, then write Manim. Do not invent a different voice or subtitle setting.",
          undefined,
          jobDigest(payload),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "get_scene",
    {
      title: "Get scene details",
      description:
        "Load one scene: narration, Manim code, preview image, clip URL, and VLM notes so you can show it or edit it.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        scene_id: z.string().min(1),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: SCENE_OUTPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ job_id, scene_id }) => {
      try {
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = await jobPayload(origin, job);
        const scene = payload.scenes.find((item) => item.id === scene_id);
        if (!scene) return fail(new Error(`Scene ${scene_id} not found.`));
        const art = (
          Array.isArray(job.scenes) ? (job.scenes as Array<Record<string, unknown>>) : []
        ).find((item) => String(item.scene_id) === scene_id);
        const code = typeof art?.code_final === "string" ? art.code_final : "";
        const reviews = Array.isArray(art?.vlm_reviews)
          ? (art.vlm_reviews as Array<Record<string, unknown>>)
          : [];
        const last = reviews.length ? reviews[reviews.length - 1] : null;
        const framePath = typeof last?.frame_url === "string" ? last.frame_url : null;
        const comments = Array.isArray(art?.human_comments)
          ? (art.human_comments as Array<Record<string, unknown>>)
          : [];
        const markFrames = comments
          .map((item) => (typeof item.frame_url === "string" ? item.frame_url : null))
          .filter((path): path is string => Boolean(path));
        const images = await embedImages(origin, [...markFrames, framePath]);
        const detail = {
          job_id,
          ...scene,
          code: code || null,
          human_comments: comments.map((item) => ({
            id: item.id,
            comment: item.comment,
            timestamp: item.timestamp ?? null,
            global_timestamp: item.global_timestamp ?? null,
            frame_url: item.frame_url ?? null,
            author: item.author,
            created_at: item.created_at,
          })),
          vlm_reviews: reviews.map((review) => ({
            approved: review.approved,
            issues: review.issues,
            clarity_score: review.clarity_score,
            frame_url: review.frame_url,
          })),
        };
        const markNote =
          comments.length > 0
            ? ` The learner left ${comments.length} marked-frame comment(s). Use those timestamps and screenshots when calling retouch_scene.`
            : "";
        return ok(
          detail,
          UI.jobProgress,
          code
            ? `Scene details plus Manim.${markNote} Change narration with update_scene or the code with submit_scene_code / retouch_scene.`
            : "Scene details. No Manim yet — wait for storyboard approval before writing code.",
          images,
          { ...detail, vlm_reviews: detail.vlm_reviews.slice(-1) },
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "list_video_marks",
    {
      title: "List marked video frames",
      description:
        "Load frames the learner marked while watching the video, with comments, timestamps, scene ids, and screenshots. After they leave notes on a clip, call this, then retouch_scene with that comment, timestamp, and comment_id.",
      inputSchema: z.object({
        job_id: z.string().min(4),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ job_id }) => {
      try {
        const data = await apiJson<{
          marks: Array<Record<string, unknown>>;
          timeline: Array<Record<string, unknown>>;
        }>(origin, `/api/jobs/${encodeURIComponent(job_id)}/marks`);
        const marks = (data.marks || []).map((mark) => ({
          id: String(mark.id || ""),
          scene_id: String(mark.scene_id || ""),
          scene_title: typeof mark.scene_title === "string" ? mark.scene_title : null,
          comment: String(mark.comment || ""),
          timestamp: typeof mark.timestamp === "number" ? mark.timestamp : null,
          global_timestamp:
            typeof mark.global_timestamp === "number" ? mark.global_timestamp : null,
          frame_url: typeof mark.frame_url === "string" ? mark.frame_url : null,
          author: typeof mark.author === "string" ? mark.author : null,
          created_at: typeof mark.created_at === "string" ? mark.created_at : null,
        }));
        const images = await embedImages(
          origin,
          marks.map((mark) => mark.frame_url),
        );
        const text =
          marks.length === 0
            ? "No marked frames yet. The learner can pause the video, click Mark this moment, and leave a comment."
            : `The learner marked ${marks.length} frame(s). Look at the screenshots, then call retouch_scene for each scene that needs a change. Pass comment_id so the marked frame is attached.`;
        return ok(
          { job_id, marks, timeline: data.timeline || [], count: marks.length },
          UI.videoPlayer,
          text,
          images,
          {
            job_id,
            count: marks.length,
            marks: marks.map((mark) => ({
              id: mark.id,
              scene_id: mark.scene_id,
              scene_title: mark.scene_title,
              comment: mark.comment,
              timestamp: mark.timestamp,
              global_timestamp: mark.global_timestamp,
            })),
          },
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "retouch_scene",
    {
      title: "Retouch a rendered scene",
      description:
        "After a scene has code (and usually a clip), apply the user's change request: rewrite Manim and re-render that scene. If they marked a frame, pass timestamp and comment_id from list_video_marks so the screenshot is used. Use this instead of starting a new job.",
      inputSchema: z.object({
        job_id: z.string().min(4),
        scene_id: z.string().min(1),
        comment: z
          .string()
          .min(2)
          .max(2000)
          .describe("What the user wants changed in this scene."),
        timestamp: z
          .number()
          .min(0)
          .optional()
          .describe("Seconds into this scene for the marked frame."),
        comment_id: z
          .string()
          .min(1)
          .optional()
          .describe("Id from list_video_marks so the marked screenshot is attached."),
      }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ job_id, scene_id, comment, timestamp, comment_id }) => {
      try {
        await startSse(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}/scenes/${encodeURIComponent(scene_id)}/retouch/stream`,
          JSON.stringify({ comment, timestamp, comment_id }),
          { "Content-Type": "application/json" },
          { untilType: ["complete", "error"], timeoutMs: 90_000 },
        );
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        return jobResult(
          origin,
          job,
          `Retouched ${scene_id}. Show the new preview image and ask if they want more changes.`,
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "get_job",
    {
      title: "Get video job",
      description:
        "Poll one job. If poll_again is true, wait poll_after_seconds and call again with the SAME job_id. If awaiting_user, show the storyboard and wait — do not render. If video_url is set, play it. Never start a new job because a poll is still running.",
      inputSchema: z.object({ job_id: z.string().min(4) }),
      _meta: widgetMeta(UI.jobProgress),
      outputSchema: JOB_OUTPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ job_id }) => {
      try {
        const job = await apiJson<Record<string, unknown>>(
          origin,
          `/api/jobs/${encodeURIComponent(job_id)}`,
        );
        const payload = await jobPayload(origin, job);
        const note = payload.has_final_video
          ? "Video is ready. Show video_url and the preview images."
          : payload.error || payload.status === "error"
            ? `Render failed: ${payload.error || "unknown error"}. Fix scene code if needed, then call render_video once. Do not retry unchanged.`
            : payload.awaiting_user
              ? "STOP. Show the storyboard to the user and wait. They can change scenes with update_scene or edit_storyboard."
              : payload.awaiting_render
                ? "All scene code is saved. Call render_video with user_confirmed true."
                : payload.poll_again
                  ? `Still rendering. Wait ${payload.poll_after_seconds} seconds, then call get_job again with job_id ${payload.job_id}.`
                  : payload.message;
        return jobResult(origin, job, note);
      } catch (err) {
        return fail(err);
      }
    },
  );

  registerTool(
    "list_jobs",
    {
      title: "List videos",
      description: "List recent Now I Get It video jobs created through this connector.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: JOB_LIST_OUTPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit }) => {
      try {
        const data = await apiJson<{ jobs: Array<Record<string, unknown>> }>(
          origin,
          `/api/jobs?limit=${limit ?? 20}`,
        );
        const jobs = (data.jobs || []).map((job) => ({
          job_id: job.job_id,
          title: job.title,
          status: job.status,
          has_final_video: job.has_final_video,
          created_at: job.created_at,
        }));
        return ok({ jobs });
      } catch (err) {
        return fail(err);
      }
    },
  );
}
