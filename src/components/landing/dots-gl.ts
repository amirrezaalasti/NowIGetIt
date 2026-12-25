/** Draws the dots of the front page. All movement is worked out on the graphics card. */

const VERTEX = `
attribute vec4 a_from;
attribute vec4 a_to;
attribute vec4 a_seed;
uniform mat3 u_turnFrom;
uniform mat3 u_turnTo;
uniform float u_mix;
uniform float u_loose;
uniform float u_time;
uniform float u_since;
uniform float u_pour;
uniform vec2 u_canvas;
uniform vec3 u_place;
uniform vec3 u_line;
uniform vec3 u_pointer;
uniform float u_size;
varying float v_tint;
varying float v_alpha;

float eased(float t) { return t * t * (3.0 - 2.0 * t); }

void main() {
  // A few dots stay hidden until the click, then fly out as sparks.
  float spark = step(a_seed.w, 0.05);
  // Each dot leaves a little later than the last, so a drawing gathers instead of sliding.
  float own = u_mix - (a_seed.x - 0.5) * 0.35 * (1.0 - abs(2.0 * clamp(u_mix, 0.0, 1.0) - 1.0));
  vec3 p = mix(u_turnFrom * a_from.xyz, u_turnTo * a_to.xyz, own);
  float t = u_time;
  p += u_loose * 0.075 * vec3(
    sin(t * (0.9 + a_seed.x) + a_seed.y * 40.0),
    sin(t * (0.8 + a_seed.y) + a_seed.z * 40.0),
    sin(t * (0.7 + a_seed.z) + a_seed.x * 40.0));

  float fly = 1.0 - exp(-3.2 * u_since);
  float a = a_seed.x * 6.2831853;
  vec3 out_ = vec3(cos(a), sin(a), 0.0) * (0.55 + fly * (0.55 + 0.6 * a_seed.y));
  p = mix(p, out_, spark);

  float depth = 3.4 / (3.4 - p.z);
  vec2 at = p.xy * depth;

  // The dots make room for the pointer.
  vec2 away = at - u_pointer.xy;
  float near = exp(-dot(away, away) * 9.0) * u_pointer.z;
  at += normalize(away + 1e-4) * near * 0.26;

  vec2 px = u_place.xy + vec2(at.x, -at.y) * u_place.z;

  // Scrolling pours them into the top edge of the player.
  float go = eased(clamp(u_pour * 1.75 - a_seed.y * 0.75, 0.0, 1.0));
  vec2 end = vec2(mix(u_line.x, u_line.y, a_seed.z), u_line.z);
  float arc = sin(go * 3.14159);
  px = mix(px, end, go) + vec2((a_seed.x - 0.5) * 260.0, 0.0) * arc;

  gl_Position = vec4(px / u_canvas * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  gl_PointSize = u_size * mix(0.75, 1.5, a_seed.z * a_seed.z) * depth * mix(1.0, 1.7, spark) * (1.0 + near * 0.8);
  v_tint = mix(mix(a_from.w, a_to.w, clamp(own, 0.0, 1.0)), 1.0, spark);
  float back = clamp((depth - 0.74) / 0.5, 0.0, 1.0);
  v_alpha = mix(mix(0.32, 1.0, back), exp(-2.6 * u_since) * 1.2, spark) * (1.0 - smoothstep(0.93, 1.0, go));
}`;

const FRAGMENT = `
precision mediump float;
uniform vec3 u_faint;
uniform vec3 u_accent;
uniform vec3 u_hot;
uniform float u_solid;
uniform float u_show;
varying float v_tint;
varying float v_alpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.45, 1.0, d)) * v_alpha * u_show;
  if (a < 0.004) discard;
  vec3 c = v_tint < 0.0 ? mix(u_accent, u_faint, -v_tint) : mix(u_accent, u_hot, v_tint);
  gl_FragColor = vec4(c * a, a * u_solid);
}`;

export type Look = { faint: number[]; accent: number[]; hot: number[]; /** Light pages need solid dots; dark ones let them glow. */ solid: number };
export type Frame = {
  turnFrom: Float32Array;
  turnTo: Float32Array;
  mix: number;
  loose: number;
  time: number;
  since: number;
  pour: number;
  show: number;
  /** Centre and half size of the drawing, in page pixels of the canvas. */
  place: [number, number, number];
  /** Left, right and height of the edge the dots pour into. */
  line: [number, number, number];
  /** Where the pointer is in the drawing's own units, and how strongly it pushes. */
  pointer: [number, number, number];
};

export function turn([yaw, pitch, roll]: [number, number, number]): Float32Array {
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  // Roll first, then turn, then tilt towards the reader. Listed by column, as WebGL wants it.
  const rows = [
    [cy * cr, -cy * sr, sy],
    [sp * sy * cr + cp * sr, -sp * sy * sr + cp * cr, -sp * cy],
    [-cp * sy * cr + sp * sr, cp * sy * sr + sp * cr, cp * cy],
  ];
  return new Float32Array([0, 1, 2].flatMap((c) => rows.map((row) => row[c])));
}

export function dotsOn(canvas: HTMLCanvasElement, count: number) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, depth: false, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const places = new Map<string, WebGLUniformLocation | null>();
  const u = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    return places.get(name)!;
  };
  const buffer = (name: string) => {
    const made = gl.createBuffer();
    const at = gl.getAttribLocation(program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, made);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0);
    return (data: Float32Array) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, made);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    };
  };
  const [from, to, seed] = ["a_from", "a_to", "a_seed"].map(buffer);
  seed(Float32Array.from({ length: count * 4 }, () => Math.random()));

  let scale = 1;
  let drawn = count;
  return {
    /** Fewer dots, for a device that cannot keep up. They are dealt out evenly, so any part of them is a whole drawing. */
    thin() {
      drawn = Math.max(1500, Math.round(drawn * 0.6));
    },
    morph(a: Float32Array, b: Float32Array) {
      from(a);
      to(b);
    },
    resize(width: number, height: number) {
      scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(u("u_canvas"), width, height);
    },
    colours(look: Look) {
      gl.uniform3fv(u("u_faint"), look.faint);
      gl.uniform3fv(u("u_accent"), look.accent);
      gl.uniform3fv(u("u_hot"), look.hot);
      gl.uniform1f(u("u_solid"), look.solid);
    },
    draw(f: Frame) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniformMatrix3fv(u("u_turnFrom"), false, f.turnFrom);
      gl.uniformMatrix3fv(u("u_turnTo"), false, f.turnTo);
      for (const [name, value] of [["u_mix", f.mix], ["u_loose", f.loose], ["u_time", f.time], ["u_since", f.since], ["u_pour", f.pour], ["u_show", f.show]] as const) gl.uniform1f(u(name), value);
      gl.uniform1f(u("u_size"), Math.max(1.85, f.place[2] / 105) * scale);
      gl.uniform3fv(u("u_place"), f.place);
      gl.uniform3fv(u("u_line"), f.line);
      gl.uniform3fv(u("u_pointer"), f.pointer);
      gl.drawArrays(gl.POINTS, 0, drawn);
    },
  };
}
export type Dots = NonNullable<ReturnType<typeof dotsOn>>;
