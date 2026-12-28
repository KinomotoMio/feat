// The entire ABI of crates/feat-audio/src/web.rs. Copy the audio before
// requesting the next block. The meter snapshot can outlive that block.
export async function loadMusicRenderer(bytes, palette, bebop) {
  const { instance } = await WebAssembly.instantiate(bytes);
  const api = instance.exports;
  [palette, bebop].forEach((part, i) => {
    const at = api.input(i, part.byteLength);
    const input = new Uint8Array(api.memory.buffer, at, part.byteLength);
    input.set(part instanceof ArrayBuffer ? new Uint8Array(part) : part);
  });
  const rate = 48_000, frames = rate / 15, header = 3 + 16;
  if (!api.start(0)) throw Error("Could not decode instrument samples");
  return {
    rate, frames,
    start(style) { api.start(style); },
    render(style, active, activity, meters) {
      const at = api.render(style, active, activity, meters);
      const data = new Float32Array(api.memory.buffer, at, header + frames * 2);
      return {
        left: data.subarray(header, header + frames),
        right: data.subarray(header + frames),
        meter: meters ? {
          positionMs: data[0], beat: data[1], bpm: data[2], bands: Array.from(data.subarray(3, header)),
        } : null,
      };
    },
  };
}
