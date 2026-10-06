// The first bytes of each format, enough for file-type to recognise it.

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const padded = (bytes: number[], length = 64) => [
  ...bytes,
  ...Array(Math.max(0, length - bytes.length)).fill(0),
];
const ftyp = (brand: string) => padded([0, 0, 0, 20, ...ascii("ftyp"), ...ascii(brand)]);
const mpegFrame = padded([0xff, 0xfb, 0x90, 0x64], 417);

const heads = {
  mp4: ftyp("isom"),
  mov: ftyp("qt  "),
  m4a: ftyp("M4A "),
  webm: padded([
    0x1a,
    0x45,
    0xdf,
    0xa3,
    0x9f,
    0x42,
    0x86,
    0x81,
    0x01,
    0x42,
    0x82,
    0x84,
    ...ascii("webm"),
  ]),
  mp3: [...ascii("ID3"), 4, 0, 0, 0, 0, 0, 0, ...mpegFrame, ...mpegFrame],
  wav: padded([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE")]),
  jpg: padded([0xff, 0xd8, 0xff, 0xe0]),
  png: padded([0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii("IHDR")]),
  webp: padded([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBPVP8 ")]),
  gif: padded(ascii("GIF89a")),
  pdf: padded(ascii("%PDF-1.7\n")),
};

export type MediaFormat = keyof typeof heads;

export function mediaFile(format: MediaFormat, length?: number) {
  const head = heads[format];
  const bytes = new Uint8Array(Math.max(length ?? head.length, head.length));
  bytes.set(head);
  return bytes;
}
