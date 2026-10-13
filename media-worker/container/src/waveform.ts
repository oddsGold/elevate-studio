import { run, type MediaInfo } from "./ffmpeg.ts";

export const PEAK_MAGIC = "PEK1";
export const PEAK_HEADER_BYTES = 16;
export const PEAK_SAMPLE_RATE = 22050;
export const PEAK_SAMPLES_PER_BUCKET = 256;

export class PeakBuilder {
  private peaks: number[] = [];
  private min = 32767;
  private max = -32768;
  private fill = 0;
  private carry: Buffer | null = null;

  push(chunk: Buffer) {
    const data = this.carry ? Buffer.concat([this.carry, chunk]) : chunk;
    const end = data.length - (data.length % 2);
    for (let i = 0; i < end; i += 2) this.add(data.readInt16LE(i));
    this.carry = end < data.length ? data.subarray(end) : null;
  }

  finish() {
    if (this.fill > 0) this.flush();
    const count = this.peaks.length / 2;
    const out = Buffer.alloc(PEAK_HEADER_BYTES + count * 4);
    out.write(PEAK_MAGIC, 0, "ascii");
    out.writeUInt32LE(PEAK_SAMPLE_RATE, 4);
    out.writeUInt32LE(PEAK_SAMPLES_PER_BUCKET, 8);
    out.writeUInt32LE(count, 12);
    this.peaks.forEach((value, i) => out.writeInt16LE(value, PEAK_HEADER_BYTES + i * 2));
    return out;
  }

  private add(sample: number) {
    if (sample < this.min) this.min = sample;
    if (sample > this.max) this.max = sample;
    if (++this.fill >= PEAK_SAMPLES_PER_BUCKET) this.flush();
  }

  private flush() {
    this.peaks.push(this.min, this.max);
    this.min = 32767;
    this.max = -32768;
    this.fill = 0;
  }
}

export async function makeWaveform(source: string, info: MediaInfo) {
  const peaks = new PeakBuilder();
  if (info.hasAudio) {
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-i",
        source,
        "-vn",
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "-ar",
        String(PEAK_SAMPLE_RATE),
        "-ac",
        "1",
        "-",
      ],
      (chunk) => peaks.push(chunk),
    );
  }
  return peaks.finish();
}
