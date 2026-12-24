---
name: make-video
description: Make or change an explainer video with the Studio engine in this repository (no Manim, no API key). Use when asked for an explainer, animation, teaching clip or narrated video on any topic, simple or advanced, or to change one in ./videos.
---

# Make an explainer video

A video is a JSON document of scenes, spoken lines and drawings. You write the
document; the engine does layout, timing, motion and arithmetic. Never write
animation code when a block exists for it.

Use the `nowigetit-studio` MCP tools. If they are not connected, run
`node scripts/mcp.mjs` as a stdio MCP server, or use `node dist/studio/cli.mjs`.

1. **Agree on the point.** One question the video answers, who it is for
   (`everyone`, `student`, `expert`) and what they get wrong about it. Decide
   this yourself unless the person's answer would change the video.
2. **Read `studio_guide` once.** It lists every block with an example. Later, ask
   for single blocks only.
3. **`create_video`** with the whole document. Fix the errors it returns with
   `edit_video` and small operations. Do not resend the document.
4. **`preview_video` and look at the pictures.** Check that each one shows what
   the voice is saying at that moment, that nothing is crowded, and that a person
   who has never met the topic could follow it.
5. **Facts.** Give every number a `math` claim and every statement taken from a
   document a `source` claim with an exact quote (`find_quote`). Tell the person
   which `general` claims they should confirm. You cannot confirm them.
6. **`render_video`** when they are happy: `480p` to check, `1080p` to keep. Only
   scenes that changed are drawn again.

Do not set the theme by habit. Pick the one that suits the topic and the viewer:
the nine looks are described in the guide.

To change the engine itself, edit `src/studio`, then run
`npm run build:studio && npm run test:studio`.
