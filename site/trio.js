// The printed sleeve is the fallback. The moving trio is drawn from paths,
// with articulated figures, fixed instrument grips and a planted bass pin.
function printTrio(canvas) {
  const g = canvas.getContext("2d");
  if (!g) return null;
  const { sin, cos, PI, atan2 } = Math;
  const tau = 2 * PI;
  const ink = "#1c1720", black = "#100f18", soot = "#352231", chalk = "#fff1cd";
  const red = "#f1401c", ruby = "#ac2718", wine = "#651b22", coral = "#ff7141";
  const blue = "#1449a9", navy = "#0d2253", lake = "#286bd5";
  const skin = "#b85826", warm = "#d97834", shade = "#72301e", umber = "#492020";
  const gold = "#efa12b", brass = "#a74e13", lemon = "#ffda6a";
  const shapes = new Map();
  const place = ([x, y], angle = 0) => {
    const u = cos(angle), v = sin(angle);
    return (a, b) => [x + a * u - b * v, y + a * v + b * u];
  };
  function local([x, y], angle, draw) {
    g.save();
    g.translate(x, y);
    if (angle) g.rotate(angle);
    draw();
    g.restore();
  }
  function shape(c, d, stroke = 0) {
    if (!shapes.has(d)) shapes.set(d, new Path2D(d));
    const path = shapes.get(d);
    if (stroke) {
      g.strokeStyle = c;
      g.lineWidth = stroke;
      g.stroke(path);
    } else {
      g.fillStyle = c;
      g.fill(path);
    }
  }
  function path(points) {
    g.beginPath();
    g.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) g.lineTo(...points[i]);
  }
  function patch(c, ...points) {
    path(points);
    g.fillStyle = c;
    g.fill();
  }
  function stroke(c, w, ...points) {
    path(points);
    g.lineWidth = w;
    g.strokeStyle = c;
    g.stroke();
  }
  function oval(c, x, y, rx, ry = rx, angle = 0, weight = 0) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, angle, 0, tau);
    if (weight) {
      g.strokeStyle = c;
      g.lineWidth = weight;
      g.stroke();
    } else {
      g.fillStyle = c;
      g.fill();
    }
  }
  // A stationary screen-print texture. Spatially stable grain avoids
  // shimmer and lets the fast gestures read clearly at phone sizes.
  function makeGrain() {
    const sheet = document.createElement("canvas");
    const size = sheet.width = sheet.height = 256;
    const ctx = sheet.getContext("2d");
    const pixels = ctx.createImageData(size, size);
    let seed = 1307;
    const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
    for (let i = 0; i < pixels.data.length; i += 4) {
      const bright = rand() > .55;
      const a = rand() ** 2;
      pixels.data.set(bright ? [255, 235, 191, 31 * a] : [26, 8, 13, 54 * a], i);
    }
    ctx.putImageData(pixels, 0, 0);
    for (let i = 0; i < 270; i++) {
      ctx.fillStyle = rand() > .75 ? "#fff4dc66" : "#19091258";
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand());
    }
    return g.createPattern(sheet, "repeat");
  }
  const grain = makeGrain();
  // The grooves, matrix mark and printed label are in the plane of the LP.
  // The two soft reflections stay put as the record turns beneath the band.
  function vinyl({ beat }) {
    local([691, 1005], 0, () => {
      g.scale(1, .168);
      oval(black, 0, 66, 674);
      oval(ink, 0, 0, 678);
      for (const r of [667, 649, 634, 596, 584, 530, 512, 433, 398, 375, 350, 249]) {
        oval(r === 584 || r === 375 ? "#fad69c88" : "#f8d9ac49", 0, 0, r, r, 0, r % 2 ? 3 : 6);
      }
      for (const a of [.32, PI + .31, 2.12, PI + 2.17]) {
        g.beginPath();
        g.arc(0, 0, 657, a - .16, a + .23);
        g.arc(0, 0, 236, a + .14, a - .18, true);
        g.fillStyle = "#ffead016";
        g.fill();
      }
      g.rotate(beat * tau / 6);
      for (let i = 0; i < 14; i++) {
        const a = i * .28;
        g.beginPath();
        g.arc(0, 0, 318 + i * 23, a, a + (i % 3 ? .65 : 1.67));
        g.lineWidth = i % 3 ? 4 : 7;
        g.strokeStyle = i % 3 ? "#ffebbb75" : chalk;
        g.stroke();
      }
      oval(red, 0, 0, 233);
      oval(coral, 0, 0, 213, 213, 0, 7);
      g.beginPath();
      g.arc(0, 0, 197, .2, 1.42);
      g.arc(0, 0, 82, 1.42, .2, true);
      g.fillStyle = chalk;
      g.fill();
      for (let i = 0; i < 6; i++) {
        stroke(wine, 9, [-181, -13 + i * 13], [-102 + (i % 3) * 7, -13 + i * 13]);
      }
      oval(chalk, 0, 0, 42);
      oval(black, 0, 0, 14);
    });
  }

  // Cut the two segments separately so cuffs and hems keep their width
  // across a bend. Each seam travels from one joint to the next.
  function segment(a, b, top, bottom, c, shadow, side = 1, extension = 0) {
    const angle = atan2(b[1] - a[1], b[0] - a[0]);
    const u = cos(angle), v = sin(angle);
    const edge = ([x, y], w, offset) => [x - v * w * side + u * offset, y + u * w * side + v * offset];
    const p = edge(a, top, -top * .6), q = edge(a, -top, -top * .36);
    const r = edge(b, -bottom, extension), s = edge(b, bottom, extension);
    patch(c, p, q, r, s);
    patch(shadow, p, edge(b, bottom * .19, extension), s);
  }
  function sleeve(a, elbow, wrist, c, dark, width = 40) {
    const dir = atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]);
    segment(a, elbow, width * 1.3, width, c, dark, 1, width * .73);
    segment(elbow, wrist, width, width * .7, c, dark, 1);
    local(wrist, dir, () => {
      patch(chalk, [-16, -width * .68], [7, -width * .73], [7, width * .72], [-17, width * .76]);
      oval(ink, -6, width * .34, 4);
    });
  }
  function trouser(hip, knee, cuff, c, dark, w) {
    segment(hip, knee, w * 1.46, w, c, dark, -1, w * .6);
    segment(knee, cuff, w * 1.04, w * .88, c, dark, -1, 6);
    const to = place(knee, atan2(cuff[1] - knee[1], cuff[0] - knee[0]));
    patch(dark, to(-.6 * w, w * .46), to(w * .21, -w * .88), to(w * .83, w * .1));
    patch(dark, to(w * .2, w), to(w * .84, w), to(w * 2.85, -w * .63));
  }
  function brogue(ankle, tap, size = 1) {
    const [x, y] = ankle;
    oval("#09081699", x + 22, y + 50, 86 * size, 13 * size);
    local(ankle, -tap * .21, () => {
      g.scale(size, size);
      patch(chalk, [-22, -60], [28, -48], [18, 7], [-32, 12]);
      shape(black, "M-32 -7 L-12 5 Q2 13 17 -5 L48 15 Q63 23 98 30 L121 46 L115 53 L22 52 L3 45 L2 54 L-48 53 L-45 26Z");
      shape(chalk, "M15 -4 L29 -14 Q42 17 84 27 L52 24 Q27 11 15 -4");
      shape(chalk, "M-45 50 L1 50 M15 48 Q51 54 118 49 M38 0 L26 5 M45 8 L34 12 M54 14 L43 17", 2.6);
    });
  }
  function heel(a, lift, left) {
    const [x, y] = a;
    oval("#09081688", x + 27, y + 50, 70, 11);
    local(a, lift * .16, () => {
      if (left) {
        shape(chalk, "M-18 -32 L3 -16 L13 22 L54 34 L69 51 H10 L-13 9 L-18 44 H-25 L-32 -17 Z");
        shape(warm, "M-14 -37 L10 -26 L31 8 L53 34 L17 29 L-7 6Z");
      } else {
        shape(chalk, "M-23 -32 L14 -10 Q31 27 68 29 L104 50 H28 L-8 14 L-10 50 H-17 L-20 19 Q-37 2 -23 -32");
        shape(warm, "M-25 -36 L2 -37 L67 29 Q32 42 -7 3 L-24 -13Z");
      }
    });
  }

  function bassFace(open) {
    shape(black, "M-51 46 C-79 34 -86 -23 -57 -49 Q-31 -79 12 -65 L41 -53 L29 26 L-14 49Z");
    for (let i = 0; i < 8; i++) oval(ink, -12 - 51 * cos(i * .34 - .31), -2 - 49 * sin(i * .34 - .31), 16 + i % 2 * 5);
    shape(skin, "M-58 -33 Q-8 -88 42 -44 L51 -9 L71 1 L57 9 L65 49 Q41 79 -20 55 L-35 32 L-52 12Z");
    shape(warm, "M-31 -49 Q0 -64 37 -46 L45 -8 L67 0 L31 11 L46 33 L8 17 L-12 -24Z");
    shape(black, "M-65 -37 L-11 -62 Q-33 -44 -34 -1 L-52 6 L-51 24 L-72 9Z");
    oval(skin, -46, 18, 21, 16, .44);
    shape(ink, "M-58 18 Q-54 1 -35 19 Q-54 12 -49 26Z");
    shape(ink, "M-20 -14 Q-11 -52 14 -38 Q-13 -31 -20 -14 M-12 -7 Q4 -23 18 -9 Q1 -14 -12 -7 M33 -15 Q38 -23 45 -17Z");
    shape(ink, "M6 13 Q23 2 39 7 L42 3 L59 7 L62 13 Q40 7 6 13");
    local([6, 16], -.08, () => {
      g.scale(1, .73 + .36 * open);
      shape(umber, "M0 -2 Q19 4 58 -3 Q64 21 53 37 Q22 45 0 -2");
      shape(chalk, "M1 -2 Q27 3 56 -3 L57 9 Q34 16 12 11Z");
      shape(red, "M25 26 Q43 19 52 31 Q40 37 25 26");
    });
    shape(black, "M20 59 L43 53 L60 58 L71 44 L76 60 L51 70Z");
  }

  function bassBody(v) {
    // The scroll and bridge share the same axis. The neck pivots about the pin.
    const outline = "M-30 -645 C-61 -600 -170 -618 -154 -495 C-142 -449 -103 -425 -150 -392 C-230 -330 -188 -82 -8 -63 C178 -55 241 -277 155 -372 C105 -411 120 -464 158 -488 C180 -576 108 -610 39 -648Z";
    stroke(chalk, 9, [0, -139], [0, -2]);
    local([36, -7], 0, () => shape(wine, outline));
    local([22, 2], 0, () => shape(ruby, outline));
    shape(ink, outline, 9);
    shape(red, outline);
    shape(coral, "M-45 -605 Q-174 -594 -148 -492 Q-155 -567 -45 -605 M-158 -370 Q-231 -187 -57 -80 Q-204 -195 -158 -370");
    shape(ruby, "M112 -587 Q166 -523 123 -466 C53 -353 200 -365 154 -212 Q253 -389 139 -388 Q111 -432 157 -492 Q177 -548 112 -587");
    shape(ink, "M-17 -886 Q-47 -898 -26 -920 C-12 -950 44 -928 33 -892 L19 -843 L30 -460 L-34 -460Z");
    shape(red, "M-12 -916 C-40 -916 -47 -879 -19 -875 L-24 -814 L12 -814 L25 -894 L21 -915Z");
    oval(ruby, 4, -895, 31, 38, .32);
    oval(coral, -10, -897, 27, 33, .32);
    shape(wine, "M-22 -870 C-50 -906 -4 -942 9 -908 Q22 -880 -5 -880 Q-28 -888 -10 -904 Q4 -905 -3 -895", 6);
    for (const s of [-1, 1]) {
      for (const y of [-854, -817]) {
        stroke(gold, 6, [0, y], [s * 43, y]);
        oval(ink, s * 44, y, 10, 15, -s * .24);
      }
      local([92 * s, -358], s * -.14, () => {
        g.scale(-s, 1);
        shape(ink, "M-24 60 C17 76 -9 -73 30 -64 C57 -58 42 -29 29 -41 Q25 -57 18 -36 C12 -28 16 44 -2 62 Q-31 87 -42 61 C-50 35 -15 33 -24 60");
      });
    }
    shape(black, "M-14 -859 L14 -859 L38 -453 L-33 -453Z");
    shape(ink, "M-36 -260 L30 -260 L10 -63 H-10Z");
    shape(chalk, "M-49 -338 Q-3 -350 48 -339 L35 -321 L25 -302 L-33 -303 L-42 -323Z");
    shape(black, "M-39 -329 H39 L47 -310 L-34 -308Z");
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 14;
      const ring = i === (v.midi % 4) ? sin(v.age * 173) * v.strike * 8 : 0;
      stroke(chalk, 2.7, [x * .5, -852], [x * .9 + ring, -460], [x, -341], [x * .8, -238]);
    }
  }

  function doubleBass({ voices, beat, coda }) {
    const v = voices[1];
    const groove = sin(PI * beat - .25), weight = cos(PI * .5 * beat);
    const bob = (11 + 17 * v.drive) * groove + 11 * v.lift;
    const hip = [524 + weight * 28 * v.drive, 522 + .35 * bob];
    const turn = .055 + (.033 + .075 * v.drive) * cos(beat * 1.51 - .27) - .06 * coda;
    const body = place(hip, turn);
    const pin = [612, 943];
    const axis = .134 + (.014 + .052 * v.drive) * sin(beat * PI * .5 + .4) + .015 * v.lift;
    const onBass = place(pin, axis);
    const finger = -770 + (v.pitch - 35) * 5.7;
    const stop = onBass(83, finger + 28);
    const pluck = onBass(-63 - 14 * v.strike - 36 * (1 - v.ready), -507 + 23 * v.strike);
    const slide = body(93, -255), reach = body(-93, -289);
    const neck = body(-6, -332 + .56 * bob);
    const head = body(0, -418 + .72 * bob);
    const tilt = turn - .37 + .21 * sin(PI * beat - .88) - .14 * v.lead - coda * .29;
    for (const side of [-1, 1]) {
      const foot = [side < 0 ? 421 : 790, 876];
      trouser(body(side * 60, -31), [foot[0] - side * 42 + bob, 688], [foot[0], foot[1] - 15], ink, black, 53);
      brogue(foot, 0, .79);
    }
    sleeve(slide, joint(slide, stop, 156, 158, 1), stop, ink, black, 39);
    stroke(shade, 54, neck, head);
    patch(skin, [neck[0] - 20, neck[1] + 28], [neck[0] + 23, neck[1] + 42], [head[0] + 34, head[1] + 68], [head[0] - 17, head[1]]);
    local(head, tilt, () => bassFace(groove * .5 + .5));
    local(hip, turn, () => {
      shape(ink, "M-142 -329 L-38 -301 L-34 -343 L30 -333 L51 -289 L138 -268 L80 -37 L63 75 L-28 10 L-109 106 L-89 -57Z");
      shape(black, "M-107 -279 L-97 -106 L-124 -173 L-111 -11 L-65 -115 L-82 -195 M-58 -298 L-77 -239 L4 -97 L-49 -252Z");
      shape(chalk, "M-40 -343 L-4 -319 L28 -342 L10 -141Z M44 -199 L98 -240 L82 -204Z");
      shape(black, "M-6 -317 L6 -306 L2 -287 L15 -201 L10 -164 L-4 -209 L-2 -285 L-20 -289Z");
      shape(soot, "M14 -145 L30 -314 L67 -278 L46 -265 L72 -251Z");
      shape(chalk, "M-84 8 L-42 -64 L-7 -25Z");
    });
    local(pin, axis, () => {
      bassBody(v);
      if (v.gain) bassNotes(v, beat);
    });
    // Left-hand fingering. The right index hooks the string, then releases it.
    local(stop, axis, () => {
      shape(shade, "M7 11 L21 -21 L-44 -67 Q-73 -77 -112 -35 L-81 -8 L-43 -12 L-24 -2Z");
      for (let i = 0; i < 4; i++) {
        const y = -47 + i * 11;
        const push = v.midi % 4 === i ? 7 : 0;
        stroke(i % 2 ? skin : warm, 12, [1, -15], [-54, y], [-76 - push, y + 2], [-105 - push, y + 28 - i * 2]);
      }
      patch(warm, [-49,-45], [-5,-21], [-10,16], [-55,-12]);
    });
    sleeve(reach, joint(reach, pluck, 164, 165, 1), pluck, ink, black, 43);
    local(pluck, axis + .19 - v.strike * .23, () => {
      shape(skin, "M-2 -27 L24 -25 Q77 -18 89 11 L54 37 L20 20 L-5 17Z");
      for (let i = 0; i < 4; i++) {
        const x = 73 - i * 13;
        const curl = i === 1 ? v.strike * 35 : v.strike * 6;
        stroke(umber, 15, [x, i * 6], [x + 18, 25 + i * 6], [x + 25 - i * 6 - curl, 67 - i * 4]);
        stroke(i === 0 ? warm : skin, 11, [x, i * 6], [x + 17, 25 + i * 6], [x + 25 - i * 6 - curl, 66 - i * 4]);
      }
    });
  }

  function saxFace(blow) {
    // Coils and a pair of ivory cat-eye frames.
    oval(ink, -32, 0, 75, 71);
    for (let i = 0; i < 19; i++) {
      const x = -35 + 67 * cos(i * 2.39), y = -4 + 58 * sin(i * 2.39) - x * .33;
      oval(i % 3 ? ink : black, x, y, 28 + i % 4 * 4, 28 + i % 3 * 5, i);
      if (i % 2) local([x - 22, y - 13], -.3, () => {
        shape(soot, "M-2 19 Q4 -9 31 -8 Q5 0 -2 19");
        shape("#d6ac738c", "M4 11 Q8 -3 27 -4 Q14 -3 4 11 M10 13 Q13 1 23 1Z");
      });
    }
    shape(skin, "M-39 -8 Q-17 -27 -9 -60 Q42 -68 55 -39 L69 -19 L64 -8 L76 4 L66 12 L70 18 Q75 50 56 65 Q40 76 -18 47 L-51 0Z");
    shape(warm, "M-13 -31 L8 -55 Q47 -52 62 -19 L36 10 L58 48 L19 32 L-8 3Z");
    shape(shade, "M-6 12 L24 33 L52 65 L5 53 L-19 34Z");
    shape(ink, "M-30 0 L-21 -42 Q4 -55 9 -86 C19 -26 -28 -27 -30 0 M57 -44 Q39 -78 17 -67 L-4 -81 Q41 -91 57 -44Z");
    oval(skin, -18, 11, 18, 22, -.5);
    shape(shade, "M-30 7 Q-18 -6 -9 15 Q-15 6 -24 10Z");
    oval(chalk, -23, 32, 12, 14);
    oval(lemon, -18, 37, 6, 6);
    oval(warm, 33, 24, 16 + blow * 3, 10 + blow * 5, .3);
    shape(ink, "M51 11 Q53 4 65 9 L56 13Z M-3 -32 Q15 -59 36 -36 Q16 -45 -3 -32 M56 -32 Q63 -47 76 -33Z");
    shape(wine, "M39 23 Q59 28 68 18 L83 24 L73 39 Q54 42 39 23");
    shape(red, "M47 30 Q64 30 72 26 L80 29 Q71 43 47 30");
    shape(black, "M50 27 L82 21 L81 29Z");
    shape(chalk, "M-23 2 L-37 1 L-4 -29 L-18 -53 Q15 -52 47 -22 L56 -23 Q67 -36 99 -34 L79 -2 Q64 11 54 -16 L47 -16 Q35 13 11 3 L-2 -22Z");
    shape(black, "M-6 -43 Q29 -35 41 -19 Q24 23 5 -23Z M59 -17 Q67 -28 88 -28 L76 -7 Q64 4 59 -17");
    shape(soot, "M4 -32 L11 -16 L15 -31L21 -29L19 -12 L31 -26Z");
  }

  function sax(v) {
    const neck = "M2 1 C54 12 104 9 72 72";
    const bow = "M70 68 L-43 324 C-57 370 -2 379 16 335 L73 232";
    // Reed, crook and the rolled rim of the bell.
    shape(ink, neck, 24);
    shape(gold, neck, 18);
    shape(chalk, neck, 5);
    shape(ink, "M-5 -6 L33 -5 L43 16 L-1 5Z");
    shape(brass, "M17 -8 L27 -6 L34 14 L20 11Z");
    shape(ink, bow, 62);
    shape(brass, bow, 54);
    shape(gold, bow, 42);
    shape(chalk, bow, 6);
    shape(ink, "M32 285 Q53 235 53 203 L124 266 Q79 264 67 313Z");
    shape(gold, "M36 285 Q55 247 57 203 L119 260 Q68 271 59 318Z");
    shape(lemon, "M44 283 L71 216 L95 248 L52 282Z");
    oval(ink, 87, 233, 60, 25, .88);
    oval(gold, 87, 233, 57, 22, .88);
    oval(chalk, 86, 230, 48, 16, .88);
    oval(black, 87, 230, 45, 13.5, .88);
    shape(brass, "M57 203 L75 216 L89 232 L99 251 Q69 229 57 203Z");
    shape(ink, "M65 51 L84 57 L-32 346 L-63 337Z");
    for (let i = 0; i < 3; i++) {
      const x = 45 + i * 16;
      stroke(i === 1 ? lemon : gold, 4.5, [x, 65], [x - 115, 329]);
    }
    for (let i = 0; i < 11; i++) {
      const x = 77 - 10.9 * i, y = 79 + i * 25;
      const pressed = (v.midi >> (i % 5)) & 1;
      const r = i > 8 ? 14 : 10 + 2 * (i % 2);
      oval(brass, x, y, r, r + 2, .5);
      oval(pressed && v.breath ? gold : lemon, x + 1, y - 3, r - 2, r, .5);
      oval(ink, x + 3, y + 1, r * .46, r * .28, -.19);
      stroke(gold, 4, [x - 18, y - 8], [x, y]);
    }
    for (let j = 0; j < 3; j++) {
      const x = 19 - j * 12, y = 287 + j * 25;
      oval(ink, x, y, 13, 16, .4);
      oval(brass, x - 3, y, 13, 15, .4);
      oval(lemon, x - 5, y - 5, 9, 10, .4);
    }
  }

  function saxPlayer({ voices, beat, coda }) {
    const v = voices[0], sway = sin(PI * beat * .5);
    const dip = .5 + .5 * cos(PI * beat + .2);
    const punch = v.drive * sin(PI * (beat - .33));
    const hip = [146 + (16 + 19 * v.drive) * sway, 608 + (19 + 34 * v.drive) * dip + 12 * coda];
    const turn = .34 + (.03 + .105 * v.drive) * sin(PI * beat * .5 + .25) + .045 * punch - coda * .23;
    const body = place(hip, turn);
    const head = body(58, -325 - 11 * punch);
    const tilt = turn - .23 + .11 * punch - .071 * v.lift;
    const face = place(head, tilt);
    const wait = 1 - v.ready;
    const mouth = face(75 - 15 * wait, 26 + 55 * wait);
    const angle = turn - .25 + .133 * punch - .1 * v.lift + wait * .18;
    const horn = place(mouth, angle);
    const front = body(-81, -202), back = body(117, -181);
    const low = horn(-80, 218), high = horn(85, 130);
    const left = [92, 1004], right = [447, 1016];
    const tap = Math.max(0, sin(beat * PI - 1));
    const ankle = [left[0] + 1, left[1] - 34 - 17 * tap];
    const backFoot = [right[0] - 23, right[1] - 51];
    const frontHip = body(2, -10), far = body(87, -71);
    const knee = joint(frontHip, ankle, 219, 212, -1);
    const reach = joint(far, backFoot, 217, 211, -1);
    const hem = (foot, knee) => foot.map((x, i) => blend(x, knee[i], .32));
    stroke(warm, 56, [right[0] + 5, right[1] - 4], backFoot, reach);
    heel(right, 0, false);
    trouser(far, reach, hem(backFoot, reach), ink, black, 54);
    stroke(warm, 54, [left[0] + 9, left[1] - 13 - tap * 9], knee);
    heel([left[0], left[1] - tap * 7], tap, true);
    trouser(frontHip, knee, hem(ankle, knee), ink, soot, 61);
    sleeve(back, joint(back, high, 133, 138, 1), high, ruby, wine, 35);
    stroke(shade, 61, body(6, -156), head);
    patch(skin, body(-14, -210), face(-14, 21), face(40, 43), body(19, -148));
    local(hip, turn, () => {
      shape(red, "M-139 -224 L-23 -243 L-6 -169 L67 -224 L144 -200 L112 -38 L154 10 L25 -26 L-67 133 L-130 74 L-104 -35Z");
      shape(ruby, "M-126 69 L-68 129 L-54 -8 L-76 31 L-73 -83 L-104 -35Z M81 -85 L144 -200 L112 -38 L154 10 L50 -14 L23 -41Z");
      shape(wine, "M-127 -198 L-65 -95 L-80 -181Z M-125 65 L-23 -53 L-91 5Z M-101 -85 L-67 -34 L-84 -162Z");
      shape(ink, "M-34 -214 L-5 -167 L132 -184 L44 -74 L123 -97 L34 -39 L102 -21 L-7 -27Z");
      shape(chalk, "M-28 -256 L-6 -173 L62 -230 L75 -192 L-17 -91 L-45 -205Z");
      shape(ruby, "M-39 -161 L-28 -33 L-78 -117Z M1 -83 L132 -184 L58 -106Z");
      oval(ink, 8, -45, 5);
      oval(ink, -11, -25, 5);
    });
    local(head, tilt, () => saxFace(v.breath));
    local(mouth, angle, () => sax(v));
    if (v.gain) burst(horn(87, 233), angle - .69, v, beat, false);
    local(high, angle, () => {
      patch(skin, [-7,-20], [13,-29], [17,20], [4,36], [-19,28]);
      for (let i = 0; i < 4; i++) {
        const x = -29 - i * 6 - ((v.midi >> i) & 1) * 6;
        const y = -18 + i * 12;
        stroke(umber, 13, [8, y], [-8, y - 6], [x, y]);
        stroke(i % 2 ? skin : warm, 9, [9, y], [-8, y - 6], [x, y]);
      }
    });
    const elbow = joint(front, low, 146, 138, 1);
    patch(wine, body(-118, -203), body(-63, -169), elbow, body(-87, -57));
    patch(wine, elbow, [low[0], low[1] + 45], [elbow[0] - 13, elbow[1] + 60]);
    sleeve(front, elbow, low, red, ruby, 47);
    patch(coral, body(-113, -224), body(-69, -227), [elbow[0] - 11, elbow[1] - 23]);
    local(low, angle + .17, () => {
      oval(chalk, 0, 0, 17, 32, .08, 9);
      patch(skin, [0,-20], [32,-21], [50,-32], [82,-20], [62,17], [30,19], [0,14]);
      for (let i = 0; i < 4; i++) {
        const x = 70 - 6 * i, y = -25 + i * 12;
        const key = ((v.midi >> (i + 1)) & 1) * 9;
        stroke(umber, 14, [40, y + 8], [x, y], [x + 19, y + 24 - key]);
        stroke(i === 0 ? warm : skin, 11, [40, y + 8], [x, y], [x + 19, y + 24 - key]);
      }
    });
  }

  function brassFace(v) {
    shape(black, "M-49 56 Q-99 40 -88 -20 Q-78 -93 -6 -81 Q18 -79 31 -55 L-43 34Z");
    for (let i = 0; i < 13; i++) {
      const a = .45 + i * .199;
      oval(ink, -9 - 74 * sin(a), 4 + 69 * cos(a), 13 - i * .3);
    }
    shape(skin, "M-70 8 L-25 -54 Q5 -72 44 -48 L53 -18 L76 -3 L57 4 L73 17 L64 30 L65 51 L47 63 L-31 53Z");
    shape(warm, "M-53 -1 Q-9 -81 42 -45 L55 -7 L70 -2 L54 1 L42 36 L17 33Z");
    shape(shade, "M-57 5 L-33 13 L22 55 L62 48 L45 63 L-18 59Z");
    oval(skin, -46, 12, 22, 19, .5);
    shape(umber, "M-61 15 Q-56 -10 -35 13 Q-51 6 -44 23 L-53 14Z");
    shape(black, "M27 60 L46 78 L75 64 L62 43 L53 56Z");
    shape(ink, "M-12 -24 Q4 -53 26 -43 Q1 -37 -12 -24 M49 -36 Q59 -44 67 -35Z");
    oval(warm, 38, 17, 17 + v.breath * 7, 15 + v.breath * 5);
    shape(umber, "M36 3 Q42 -8 55 0 Q42 -1 46 7Z");
    shape(black, "M50 9 Q62 3 69 12 L83 13 L76 18 Q63 10 50 22Z");
    shape(wine, "M46 23 Q64 14 77 18 L75 27 Q57 33 46 23");
    stroke(ink, 5, [-47, -5], [9,-21], [57,-21]);
    oval(ink, 10, -14, 19, 17, -.18);
    oval(ink, 56, -22, 14, 17, -.18);
    shape(soot, "M-6 -21 L5 -29 L20 -14 L13 -11Z M48 -34 L58 -36 L67 -25 L63 -21Z");
    shape(chalk, "M-3 -21 L5 -26 L8 -24 L-5 -17Z M47 -29 L51 -34 L57 -34 L49 -29Z");
  }

  function trumpet(v) {
    const slide = "M44 12 H184 C231 12 235 74 193 74 H101 C65 74 63 35 99 35 H171";
    shape(ink, slide, 22);
    shape(brass, slide, 16);
    shape(lemon, slide, 7);
    shape(ink, "M33 4 L210 4 Q259 5 284 -56 L287 69 Q263 24 208 23 H35Z");
    shape(gold, "M34 7 L222 7 Q254 6 282 -43 L282 60 Q263 17 201 19 L31 19Z");
    shape(chalk, "M181 10 H222 Q265 4 282 -42 L277 -3 L251 6 L257 11Z");
    shape(brass, "M211 16 Q258 9 281 26 L283 54 Q258 20 211 16");
    stroke(ink, 13, [0, 0], [20, 0], [46, 12]);
    stroke(lemon, 7, [0, 0], [20, 0], [46, 12]);
    shape(chalk, "M3 -10 H12 L21 -2 V4 L11 11 H3Z");
    stroke(brass, 4, [28, 0], [25, 8]);
    for (let i = 0; i < 3; i++) {
      const x = 102 + i * 22;
      const press = v.ready * (v.midi % (5 - i) % 2);
      const y = -26 + press * 12;
      stroke(ink, 16, [x, -5], [x, 59]);
      stroke(gold, 11, [x, -5], [x, 59]);
      stroke(chalk, 3.4, [x - 2, 0], [x - 2, 48]);
      stroke(brass, 6, [x, -6], [x, y]);
      oval(gold, x, y, 12, 4.5);
      oval(chalk, x, y - 2, 11, 3);
    }
    oval(brass, 283, 5, 24, 68, -.02);
    oval(chalk, 286, 5, 23, 67, -.02);
    oval(gold, 288, 5, 20, 64, -.02);
    oval(ink, 290, 4, 17, 57, -.02);
    shape(brass, "M287 -51 Q309 6 283 49 Q299 -6 287 -51");
    shape(chalk, "M298 -20 L296 34 L300 14Z");
  }

  function trumpetPlayer({ voices, beat, coda }) {
    const v = voices[2];
    const sway = sin(beat * PI * .5 - 1.2);
    const swing = cos(beat * PI - .73);
    const lean = -.41 - .17 * v.ready + (.027 + v.drive * .118) * sway - .045 * v.lift - coda * .13;
    const hip = [1131 + 28 * v.drive * sway, 615 + (17 + v.drive * 22) * swing + 15 * coda];
    const body = place(hip, lean);
    const head = body(-23, -321 + 7 * v.drive * swing);
    const tilt = lean * .78 + .068 * swing + .17 * (1 - v.ready) - .07 * v.lift - .17 * coda;
    const face = place(head, tilt);
    const mouth = face(75 - 12 * (1 - v.ready), 21 + 78 * (1 - v.ready));
    const angle = lean - .02 + .85 * (1 - v.ready) + v.drive * .161 * sin(beat * PI - .56)
      - v.lift * .13 - coda * .12;
    const horn = place(mouth, angle);
    const front = body(-97, -235), back = body(72, -178);
    const near = horn(65, 48), far = horn(161, 88);
    const leg = body(-34, -39), other = body(83, -63);
    const foot = [873, 1013], shoe = [1148, 974];
    const tap = .5 + .5 * swing;
    const ankle = [foot[0] + 26, foot[1] - 47], toe = [shoe[0] + 18, shoe[1] - 41];
    trouser(other, joint(other, toe, 240, 237, -1), toe, blue, navy, 69);
    brogue(shoe, tap, .94);
    trouser(leg, joint(leg, ankle, 208, 231, -1), ankle, blue, navy, 60);
    brogue(foot, 1 - tap);
    sleeve(back, joint(back, far, 158, 151, 1), far, navy, black, 42);
    stroke(skin, 71, body(-8, -245), head);
    patch(shade, body(-61,-258), face(-28, 52), face(26, 60), body(40, -236));
    local(hip, lean, () => {
      shape(blue, "M-136 -273 L-77 -274 L7 -274 L77 -249 L110 -99 L158 55 L29 18 L5 -39 L-39 14 L-162 -20 L-94 -125Z");
      shape(lake, "M-131 -267 L-65 -290 L-3 -263 L62 -194 L-9 -221Z");
      shape(navy, "M-151 -22 L6 -35 L-38 14Z M20 -40 L156 55 L33 18Z M-120 -77 L29 -112 L-108 -108Z M-105 -70 L-85 -126 L-37 -128Z");
      shape(chalk, "M-51 -288 L-12 -268 L39 -274 L77 -119 L28 -197Z");
      shape(ink, "M3 -264 L19 -255 L31 -265 L31 -243 L49 -189 L23 -213 L20 -243 L3 -250Z");
      shape(navy, "M-93 -264 L-52 -294 L69 -148 L-59 -216 L-36 -234Z M47 -264 L90 -239 L69 -214 L103 -205 L81 -126Z");
      oval(ink, 44, -91, 6);
      oval(ink, 53, -46, 6);
    });
    local(head, tilt, () => brassFace(v));
    local(mouth, angle, () => {
      shape(skin, "M135 94 Q107 34 136 21 L178 24 L188 87Z");
      trumpet(v);
      for (let i = 0; i < 3; i++) {
        const x = 145 + i * 13;
        stroke(shade, 14, [x + 9, 76], [x, 51], [x + 4, 43]);
        stroke(warm, 10, [x + 6, 75], [x, 49], [x + 2, 43]);
      }
      shape(skin, "M33 49 Q41 -39 69 -40 L111 -48 L114 -19 L93 5 L84 49Z");
      for (let i = 2; i >= 0; i--) {
        const x = 102 + i * 22;
        const press = v.ready * (v.midi % (5 - i) % 2);
        const y = -31 + press * 12;
        stroke(umber, 17, [59 + i * 11, 6], [x - 32, y - 26], [x - 4, y - 22], [x, y - 1]);
        stroke(i === 0 ? warm : skin, 13, [59 + i * 11, 6], [x - 32, y - 26], [x - 4, y - 22], [x, y - 1]);
      }
    });
    sleeve(front, joint(front, near, 171, 165, 1), near, blue, navy, 43);
    if (v.gain) burst(horn(290, 5), angle, v, beat, true);
  }


  // Ink leaving a bell follows its axis. The long strokes sustain between
  // attacks while the short ones answer the actual swung notes.
  function burst([x, y], direction, v, beat, brassSection) {
    const power = (.40 + .6 * v.lead) * (.56 * v.breath + .72 * v.accent + .54 * v.strike);
    if (power < .018) return;
    const reach = (.63 + .37 * v.lead) * limit(3 * power);
    const angle = brassSection ? Math.max(direction * .69, Math.atan2(50 - y, 238)) : direction;
    const room = brassSection ? Math.min(1, (1404 - x) / 259) : .67;
    local([x, y], angle, () => {
      g.scale(room * reach, reach);
      const tip = 128 + 90 * power;
      patch(chalk, [5,-8], [tip,-24], [tip * .86,8], [12,5]);
      patch(brassSection ? red : ink, [23,-26], [tip * .73,-97], [tip * .79,-62]);
      patch(brassSection ? ink : chalk, [16,19], [113 + 75 * v.strike,41], [148,74]);
      if (brassSection) patch(ink, [58,-18], [tip - 13,-56], [tip + 5,-47]);
    });
    if (brassSection && v.lead > 0) {
      const arc = (beat / 2 + .25) % 1;
      const puff = sin(arc * PI) * v.lead;
      const u = blend(x + 67, 1382, arc);
      const h = Math.max(y + 70 - 130 * arc, 68 + 22 * sin(arc * tau));
      flourish([u, h], .85 * puff, arc * .74, blue, true);
    }
  }

  function flourish(point, size, angle, colour, quaver) {
    if (size < .02) return;
    local(point, angle, () => {
      g.scale(size, size);
      if (quaver) {
        oval(colour, -13, 21, 23, 14, -.42);
        shape(colour, "M0 21 V-57 Q55 -40 36 0 Q40 -22 10 -32 V21Z");
      } else {
        shape(colour, "M0 -45 Q5 -6 36 0 Q7 3 0 45 Q-4 5 -36 0 Q-4 -3 0 -45Z");
      }
    });
  }

  function bassNotes(v, beat) {
    const flex = v.accent * 11 + 22 * v.strike;
    const strength = (.45 + .55 * v.lead) * limit(v.accent * 2 + v.breath + v.strike);
    local([59 + flex, -864], -.2, () => {
      g.scale(strength, strength);
      shape(ink, "M-13 -45 Q17 -7 -9 53 Q2 5 -13 -45 M15 -33 Q48 4 17 34 Q31 4 15 -33");
      shape(chalk, "M31 -55 Q82 0 47 43 Q69 0 31 -55");
    });
    // The second pulse radiates out from the curved lower bout.
    local([208 + flex, -239], .16, () => {
      g.scale(strength, strength);
      shape(ink, "M-14 79 Q16 2 -9 -84 Q32 3 -14 79 M17 -46 Q38 4 12 41 Q24 3 17 -46");
    });
    const arc = (beat / 2) % 1;
    flourish([107 + 35 * arc, -730 - 137 * arc], v.lead * .83 * sin(arc * PI), .49 - arc * .86, ink, true);
  }

  function paint(frame) {
    // Extra paper around the original sleeve lets elbows and horn bells
    // travel beyond the edge without changing the layout as they swing.
    const scale = canvas.width / 1520;
    g.setTransform(scale, 0, 0, scale, scale * 60, scale * 54);
    g.clearRect(-61, -55, 1522, 1218);
    g.lineCap = g.lineJoin = "round";
    vinyl(frame);
    doubleBass(frame);
    saxPlayer(frame);
    trumpetPlayer(frame);
    const v = frame.voices[0];
    const hop = (frame.beat / 2) % 1;
    flourish([176 + 190 * hop, 156 - 112 * hop], v.lead * sin(hop * PI) * (1 + .27 * v.strike),
      -.25 + hop * .7, ink, true);
    flourish([137, 95], v.lead * (.55 + .49 * v.strike), hop * .19, chalk, false);
    g.globalCompositeOperation = "source-atop";
    g.fillStyle = grain;
    g.fillRect(-61, -55, 1522, 1218);
    g.globalCompositeOperation = "source-over";
  }
  return paint;
}

// The short silent pickup never loads audio. After the first transport
// action only the player's audio clock (or a seek) can move the band.
function createTrio(button, player, score, motion) {
  const canvas = button.querySelector("canvas");
  const tutti = Array.from({ length: 4 }, () => [1, 1, 1, 1]);
  let paint, active = false, visible = false, live = false, enabled = false;
  let start, raf, lastTime, lastMix, lastPlaying;

  function pose(time, mix, force = false) {
    if (!force && lastMix === mix && lastPlaying === player.playing) {
      if (time === lastTime) return;
      if ((!live || player.playing) && time > lastTime && time - lastTime < 1 / 40) return;
    }
    paint(trioFrame(time, mix, score, !live));
    if (!lastMix) button.classList.add("animated");
    lastTime = time;
    lastMix = mix;
    lastPlaying = player.playing;
  }

  function pickup(now) {
    start ??= now;
    const t = Math.min(1, (now - start) / 4800);
    pose(15 + 4.12 * t, tutti, t === 1);
    raf = t < 1 ? requestAnimationFrame(pickup) : null;
  }

  function update() {
    if (!live && (player.playing || player.seconds > 0)) {
      live = true;
      cancelAnimationFrame(raf);
      raf = null;
    }
    if (enabled && live && player.mix.length) pose(player.seconds, player.mix);
  }

  function resize() {
    if (!enabled) return;
    const width = Math.min(1520, 5 * Math.ceil(button.clientWidth * 1.086 * Math.max(1.25, devicePixelRatio) / 5));
    if (!width || canvas.width === width) return;
    canvas.width = width;
    canvas.height = width * .8;
    if (lastMix) pose(lastTime, lastMix, true);
  }

  function restart() {
    if (!enabled || live || raf) return;
    start = undefined;
    raf = requestAnimationFrame(pickup);
  }

  function sync() {
    enabled = active && visible && motion.matches && !document.hidden;
    if (!enabled) {
      cancelAnimationFrame(raf);
      raf = null;
      return;
    }
    paint ??= printTrio(canvas);
    if (!paint) { enabled = false; return; }
    resize();
    update();
    restart();
  }

  if (window.IntersectionObserver && window.ResizeObserver && window.Path2D) {
    new IntersectionObserver(entries => {
      visible = entries.at(-1).isIntersecting;
      sync();
    }).observe(button);
    new ResizeObserver(resize).observe(button);
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    button.addEventListener("pointerenter", restart);
    button.addEventListener("focus", restart);
  }
  return {
    update,
    enter() { if (!active) { active = true; sync(); } },
    leave() { active = false; sync(); },
  };
}
