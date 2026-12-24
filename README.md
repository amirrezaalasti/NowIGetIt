<p align="center">
  <img src="public/brand-lockup.png" alt="Now I Get It" width="280" />
</p>

<p align="center">
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs&logoColor=white" alt="Next.js" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React" /></a>
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white" alt="Python" /></a>
  <a href="https://fastapi.tiangolo.com/"><img src="https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white" alt="FastAPI" /></a>
  <a href="https://3b1b.github.io/manim/"><img src="https://img.shields.io/badge/Manim-first%20generator-e07a5f?logo=python&logoColor=white" alt="Manim" /></a>
  <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-ChatGPT%20%2F%20Claude%20%2F%20Cursor-6366f1" alt="MCP" /></a>
  <a href="https://vercel.com/"><img src="https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white" alt="Vercel" /></a>
  <a href="https://openrouter.ai/"><img src="https://img.shields.io/badge/LLM-OpenRouter-6366f1" alt="OpenRouter" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Proprietary-red" alt="License" /></a>
</p>

Now I Get It turns a question into an explainer video that anyone can follow, whether the topic is a flat tyre or gradient descent. It also makes podcasts, quizzes and interactive labs, and turns documents into study slides. Use it in the browser, from ChatGPT, Claude or Cursor, or as a local tool for a coding agent.

Try it at **[nowigetit.vercel.app](https://nowigetit.vercel.app)**. You can edit and export a sample video there without signing in. Videos are drawn, exported and kept [on your own device](#public-site).

| I want to… | Go here |
|---|---|
| Make a video in the browser | [Getting started](#getting-started) |
| Understand how videos are made | [Studio](#studio) |
| Use it from ChatGPT, Claude or Cursor | [MCP servers](#mcp) |
| Make videos on my own machine with a coding agent | [Local server](#local) |
| Make a podcast, quiz or lab | [Learn](#learn) |
| Study a PDF or slide deck | [Understand](#understand) |
| Know what the public site can do | [Public site](#public-site) |
| Deploy it | [Deploy](#deploy) |
| Open videos from the first generator | [First generator](#classic) |

---

## Studio <a id="studio"></a>

A video is a **document**, not a program: scenes, spoken lines, and drawings from a fixed set of blocks. A model decides what to say and show. The engine in `src/studio` does the layout, timing, motion and arithmetic.

```
question → document → check → play in the browser → change it → record voice → export
             ↑ one model call     ↑ drawn live, nothing rendered      ↑ made on your device
```

**Why not generated animation code?** The first version asked a model to write Manim for every scene. Most of its effort went into rewriting code that did not run or did not fit. A document cannot have a syntax error, is far shorter to write, and can be checked before anything is drawn.

**What a scene can hold.** Text, lists, cards, formulas, graphs, charts, flow diagrams, code, tables, big numbers, timelines, pictures (yours, or about 1,600 built in), 2D drawings and 3D models. For anything else there is a `custom` block that runs a small drawing script.

**Who it is for.** `everyone`, `student` or `expert`. For everyone, sentences must be short, and a hard word is explained on screen the first time it is spoken.

**Looks.** Night, Paper, Blueprint, Chalkboard, Playground, Storybook, Swiss, Arcade and High contrast. They differ in type, line, shape and texture, and you can switch at any time. Add your own colour, and choose wide, tall or square.

**Facts.** Every statement the video relies on is one of three kinds:

| Kind | How it is checked |
|---|---|
| `math` | Calculated |
| `source` | Its quote must be in the attached document |
| `general` | Listed until a person confirms it. A model cannot confirm it |

This shows which statements have been checked. It does not prove that a general statement is true, so read that list before you publish.

**Cost.**

| Step | What it uses |
|---|---|
| Draft | One model call, plus a repair of only the scenes that failed a check |
| Change in plain words | One call that returns a few small edits |
| Editing by hand, previews, looks | Nothing |
| Voice | Only lines that are new or changed |
| Export | Nothing. Your browser draws and encodes the file |
| From a chat app or coding agent | No model call on the server |

---

## MCP servers <a id="mcp"></a>

Your assistant writes the video and the server checks it. You watch, edit and export it in your browser. Setup steps for each app are on **`/connect`**. Sign-in is Google OAuth, with no key or client ID to paste.

| Address | Tools |
|---|---|
| `/api/mcp` | Everything current |
| `/api/mcp/studio` | Videos |
| `/api/mcp/sources` | Documents and study slides |
| `/api/mcp/learn` | Podcasts, quizzes, labs |
| `/api/mcp/classic` | Videos from the first generator |

Production: `https://nowigetit.vercel.app/api/mcp`. The [public site](#public-site) has this address only, with the video tools. A video waits there for up to a week; when you open its link, your browser saves it on your device.

Try asking:

```
Make a one-minute video about why bread rises. My eight-year-old should understand it.
```

```
Explain this paper in two minutes for my students. Only use statements that are in it.
```

```
Open my mortgage video, make the second scene simpler, and give it the chalkboard look.
```

<details>
<summary>Video tools</summary>

| Tool | What it does |
|---|---|
| `studio_guide` | The document format, every block with an example, and teaching advice |
| `create_video` | Save a document and check it |
| `edit_video` | Small changes: one line, one block, one scene, the look |
| `get_video` / `list_videos` | Read a video, or find one |
| `preview_video` | Pictures of chosen scenes, and what does not fit |
| `attach_sources` / `find_quote` | Base a video on documents, and find exact quotes (`attach_source` on the public site) |
| `add_picture` | Use a picture from a public link |
| `confirm_facts` | Record what the person confirmed |
| `voice_video` / `render_video` | Record the voice; export MP4 and captions (on the public site, a link to export in the browser) |

</details>

<details>
<summary>Document tools</summary>

| Tool | What it does |
|---|---|
| `upload_document` | PDF/PPTX/DOCX → study slides (`file_url` or `file_base64`) |
| `extract_source` | Read a file to text for video / podcast / quiz / lab (`source_doc_ids`) |
| `list_documents` | Converted docs for this account |
| `get_document` | Slide titles, block ids, signed HTML URLs — also used to poll |
| `ask_document` | `explain`, `quiz`, `simplify`, `deepen`, `translate`, `extract_formula`, `misconceptions`, `turn_into_video_prompt`, `freeform`, … |

Max upload **25 MB**. Prefer a public HTTPS URL from chat clients.

</details>

<details>
<summary>Learn tools</summary>

| Tool | What it does |
|---|---|
| `create_podcast` | Teaching plan → script → spoken episode (`audio_url` + chapters). Optional `source_doc_ids` |
| `create_quiz` | Standalone quiz from a prompt or attached notes |
| `grade_quiz` | Score answers `{question_id, answer}` |
| `create_interactive` | Parameterized lab with learning phases — open `learn_url` to play |
| `get_learn_item` | Reload a `pod_` / `quiz_` / `lab_` item |

</details>

`search`, `fetch` and `get_usage` are on the main address.

To look at the tools by hand, run `npx @modelcontextprotocol/inspector@latest` against `http://localhost:3000/api/mcp` (Streamable HTTP). `MCP_CONNECTOR_TOKEN` is a shared key for this purpose only.

### Local server, no account and no key <a id="local"></a>

Open this repository in Claude Code or Cursor. `.mcp.json` and `.cursor/mcp.json` start the `nowigetit-studio` server, which keeps videos as folders in `videos/`, renders on your machine and uses the system voice. The `make-video` skill tells the agent how to work with it.

```bash
npm install
npm run mcp                                                 # what the config files start
```

It needs `ffmpeg` and a Chromium: installed Google Chrome works, or run `npx playwright-core install chromium-headless-shell`. On Linux the voice is `espeak-ng`. Set `STUDIO_TTS_COMMAND` to use any other speech program: it gets the words on stdin and writes the file named in `STUDIO_OUT`.

---

## Learn <a id="learn"></a>

At **`/learn`**: a two-voice **podcast** with chapters and a transcript, a **quiz** with explained answers, or a **lab** with sliders and goals to reach. Each can start from a prompt or an attached file.

## Understand <a id="understand"></a>

Only on your own server. At **`/understand`**: [Docling](https://github.com/docling-project/docling) turns a PDF, PPTX or DOCX into slides. Click any part for an explanation, a quiz question, or what a figure shows.

## Your own keys <a id="byok"></a>

At **`/settings`**: OpenRouter, OpenAI, Gemini, Anthropic, Groq, DeepSeek, Mistral, xAI, Together, Fireworks, or any OpenAI-compatible host. Keys are encrypted. Your own server stores them; the public site keeps them in a cookie in your browser and stores no copy. Pick one provider for writing and one for voice. Your own key does not count against the shared monthly quota.

## YouTube

Only on your own server. Connect a channel in Settings, then choose **Publish to YouTube** in the export window. In Google Cloud, enable **YouTube Data API v3** and add `{origin}/api/youtube/callback` to the OAuth client used for login.

---

## Getting started <a id="getting-started"></a>

You need Node.js 20 or newer, Python 3.12, `ffmpeg`, a Chromium (see [Local server](#local)) and an [OpenRouter key](https://openrouter.ai/).

```bash
cp .env.example .env && cp .env.example .env.local          # fill in both; AUTH_SECRET must match

python3.12 -m venv .venv && source .venv/bin/activate
pip install -U pip wheel && pip install -r requirements.txt

npm install
npm run dev:all                                             # API on 8000, site on 3000
```

Open [http://localhost:3000](http://localhost:3000) and sign in. Without a key you can still open an example, edit it by hand and export it without a voice.

<details>
<summary>Settings</summary>

| Variable | Needed | What it is |
|---|---|---|
| `OPENROUTER_API_KEY` | For writing | Writes drafts and changes |
| `OPENROUTER_MODEL` | No | The writing model |
| `TTS_*` | No | Voice. Uses the OpenRouter key unless `TTS_API_KEY` is set |
| `AUTH_SECRET` | Yes | Shared by the site and the API (`openssl rand -hex 32`) |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Yes | Google sign-in |
| `NEXT_PUBLIC_API_BASE_URL` | No | Leave empty |
| `MONGODB_URI`, `MONGODB_DB` | No | Users, library and usage in MongoDB. Otherwise SQLite. Videos stay under `ARTIFACTS_ROOT` |
| `STUDIO_MAX_RENDERS` | No | Exports at once (1) |
| `STUDIO_RENDER_WORKERS` | No | Browser pages drawing one export |
| `STUDIO_CHROMIUM` | No | Path to a specific Chromium |
| `OPENROUTER_MODEL_MANIM`, `OPENROUTER_VLM_MODEL`, `OPENROUTER_IMAGE_MODEL`, `ENABLE_MANIM_RENDER` | No | First generator only |

</details>

<details>
<summary>Google OAuth setup</summary>

1. Create an OAuth client in [Google Cloud Console](https://console.cloud.google.com/apis/credentials) (type: Web application).
2. Authorized redirect URI: `http://localhost:3000/api/auth/callback/google` (and your production `https://…/api/auth/callback/google`).
3. Put the client ID/secret in `.env` and `.env.local` as `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.
4. Use the **same** `AUTH_SECRET` in both Next.js and the FastAPI process (Python loads `.env`).

</details>

### Checks

```bash
npm run test:studio                                         # engine and local MCP server
.venv/bin/python -m pytest backend/tests                    # pip install pytest
npx tsc --noEmit && npm run lint
```

---

## Where things are

```
src/studio/            the engine: spec, checks, timing, looks, blocks, renderer, MCP tools
  runtime/             draws a video at any moment; the same code previews and exports
  node/                renderer, command line, local MCP server
src/components/studio/ composer and editor
src/lib/mcp/           hosted MCP servers and sign-in
backend/studio/        drafts, changes, voice and exports: /api/studio
backend/learn/         podcasts, quizzes, labs
backend/documents/     Understand
backend/pipeline/      first generator
api/index.py           FastAPI entry
```

`npm run build:studio` builds the engine into `public/studio` and `dist/studio`. `dev` and `build` run it for you.

### Studio API

For your own server; the public site has only `/api/studio/options`, `/api/studio/health` and the three `/api/studio/device/…` calls. Needs `Authorization: Bearer <token>` from `GET /api/auth/api-token`. File links also accept `?access_token=`.

| Method | Path | |
|---|---|---|
| `GET` `POST` | `/api/studio` | List videos; start a draft |
| `GET` | `/api/studio/options` | Voices, languages, and what is set up |
| `POST` | `/api/studio/import` | Save a finished document |
| `GET` | `/api/studio/{id}` | The video: document, checks, progress, files |
| `POST` | `/api/studio/{id}/edit`, `/undo`, `/change` | Small edits; undo; a change in plain words |
| `POST` | `/api/studio/{id}/voice`, `/render`, `/stop` | Record; export; stop |
| `POST` | `/api/studio/{id}/pictures` | Add a picture |

### Examples page

`/examples` needs no sign-in. The live samples are the documents in `src/studio/examples`. The recorded ones are listed in `src/lib/examples/manifest.ts`.

**Media.** The short clips, posters, GIFs and audio are in `public/samples/` and are deployed with the site. The two-minute recording on the home page is a 120 MB Git LFS file in `sampleVideo/`, which `npm run dev` copies into place. It is not deployed: set `NEXT_PUBLIC_SAMPLE_VIDEO_URL` to a copy hosted elsewhere, or the page leaves that section out.

---

## Deploy <a id="deploy"></a>

**The public site runs on Vercel, and pushing to `main` deploys it.** It needs no database, no file storage and no rendering server.

### What runs where on the public site <a id="public-site"></a>

| | Where |
|---|---|
| Playing, checking, editing, undo | The visitor's browser |
| Drawing and encoding the MP4 | The visitor's browser |
| Reading attached PDF, Word, PowerPoint and text files | The visitor's browser |
| Videos, voice recordings, pictures, lessons | The visitor's browser (IndexedDB). "Save a copy" in the library makes a file to keep or move |
| Writing a draft, a change in plain words, a voice | A request to Vercel, which passes it to the model and stores nothing |
| Videos sent by a chat app | Vercel's runtime cache, for a week at most |

So clearing the browser's data deletes a visitor's videos, and a video does not appear on their other devices by itself.

Exporting needs a current Chrome, Edge, Safari or Firefox. Understand, publishing to YouTube and the first generator need a server that keeps files, so the public site shows a note in their place.

### Settings on Vercel

Set `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` and `OPENROUTER_API_KEY`. The on-device mode turns itself on there. To try it locally, set `NEXT_PUBLIC_STUDIO_ON_DEVICE=1` when you build the site and `STUDIO_ON_DEVICE=1` for the API.

**Limit what the shared key can spend.** Each person may make 20 drafts, 120 changes and 800 voice lines a day with it, but that is counted by each running copy of the server and starts again when Vercel replaces one. Set a credit limit on the key itself at OpenRouter. People who add their own key are not limited.

`GET /api/studio/health` needs no sign-in and says whether the checks run and whether the shared keys for writing and voice work.

### Your own computer or server

Here projects are files and rows on the server, which also draws videos if it has Node.js, Chromium and `ffmpeg`. `Dockerfile.app` has all three; give it at least 2 GB of memory and keep `ARTIFACTS_ROOT` on a volume.

Optional services: `Dockerfile.docling` for Understand (`DOCLING_WORKER_URL`), and `Dockerfile` for Manim (`RENDER_WORKER_URL`), which only the first generator needs.

The browser export uses [Mediabunny](https://mediabunny.dev) and its AAC encoder (both MPL-2.0).

---

## First generator <a id="classic"></a>

The first version wrote Manim code for every scene and reviewed each frame with a vision model. It is slower and costs more. It is still here so that older videos can be opened, retouched and rendered again: `/classic`, `/pipeline` and `/api/mcp/classic`. To run it locally, also install `requirements-local.txt` and `cairo`, `pango`, `pkg-config` and `glew`, and set `ENABLE_MANIM_RENDER=true`.

---

## License

**Proprietary — all rights reserved.** See [`LICENSE`](./LICENSE).

This project is **not** free to use. Company, commercial, organizational, and unpaid personal use are prohibited without a written paid license from the copyright holder. For licensing: amirrezaalasti@gmail.com
