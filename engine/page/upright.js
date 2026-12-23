const text = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

function* chunks(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (data.getUint16(0) === 0xffd8) {
    for (let at = 2; bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += bytes[at + 1] === 0xff ? 1 : 2 + data.getUint16(at + 2)) {
      if (bytes[at + 1] === 0xe1) yield [at + 4, at + 2 + data.getUint16(at + 2)];
    }
  } else if (text(bytes, 1, 3) === "PNG") {
    for (let at = 8; at + 8 < bytes.length; at += 12 + data.getUint32(at))
      if (text(bytes, at + 4, 4) === "eXIf") yield [at + 8, at + 8 + data.getUint32(at)];
  } else if (text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 4) === "WEBP") {
    for (let at = 12; at + 8 < bytes.length; ) {
      const size = data.getUint32(at + 4, true);
      if (text(bytes, at, 4) === "EXIF") yield [at + 8, at + 8 + size];
      at += 8 + size + (size % 2);
    }
  }
}

function orientations(bytes) {
  const found = [];
  try {
    for (const [chunk, end] of chunks(bytes)) {
      const named = text(bytes, chunk, 6) === "Exif\0\0";
      if (!named && !["II", "MM"].includes(text(bytes, chunk, 2))) continue;
      const start = named ? chunk + 6 : chunk;
      const tags = new DataView(bytes.buffer, bytes.byteOffset + start, Math.min(end, bytes.length) - start);
      const little = tags.getUint16(0) === 0x4949;
      const first = tags.getUint32(4, little);
      const count = tags.getUint16(first, little);
      for (let at = first + 2; at < first + 2 + count * 12; at += 12) {
        if (tags.getUint16(at, little) !== 0x0112) continue;
        found.push({ value: tags.getUint16(at + 8, little), clear: () => tags.setUint16(at + 8, 1, little) });
      }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return found;
}

export function asStored(bytes) {
  const copy = bytes.slice();
  for (const { clear } of orientations(copy)) clear();
  return copy;
}

export async function upright(bytes) {
  if (orientations(bytes).every(({ value }) => value === 1)) return bytes;
  const image = await createImageBitmap(new Blob([bytes]));
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  const type = bytes[0] === 0xff ? "image/jpeg" : "image/png";
  return new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.95 })).arrayBuffer());
}
