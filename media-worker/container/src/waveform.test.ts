import { describe, expect, it } from "vitest";
import { PEAK_HEADER_BYTES, PeakBuilder } from "./waveform.ts";

function pcm(samples: number[]) {
  const buffer = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => buffer.writeInt16LE(sample, i * 2));
  return buffer;
}

function read(pek: Buffer) {
  const count = pek.readUInt32LE(12);
  return {
    magic: pek.toString("ascii", 0, 4),
    sampleRate: pek.readUInt32LE(4),
    samplesPerBucket: pek.readUInt32LE(8),
    count,
    peaks: Array.from({ length: count * 2 }, (_, i) => pek.readInt16LE(PEAK_HEADER_BYTES + i * 2)),
  };
}

describe("PeakBuilder", () => {
  it("writes the Mac header and one min/max pair per 256 samples, keeping the last partial bucket", () => {
    const samples = [
      ...Array.from({ length: 256 }, (_, i) => i - 100),
      ...Array.from({ length: 10 }, () => 7),
    ];
    const builder = new PeakBuilder();
    builder.push(pcm(samples));

    const pek = builder.finish();

    expect(pek.length).toBe(PEAK_HEADER_BYTES + 2 * 4);
    expect(read(pek)).toEqual({
      magic: "PEK1",
      sampleRate: 22050,
      samplesPerBucket: 256,
      count: 2,
      peaks: [-100, 155, 7, 7],
    });
  });

  it("gives the same result when ffmpeg splits a sample between chunks", () => {
    const samples = Array.from({ length: 1000 }, (_, i) => ((i * 7919) % 65536) - 32768);
    const bytes = pcm(samples);
    const whole = new PeakBuilder();
    whole.push(bytes);
    const pieces = new PeakBuilder();
    let offset = 0;
    for (const size of [1, 3, 2, 511, 7, 1000]) {
      pieces.push(bytes.subarray(offset, Math.min(offset + size, bytes.length)));
      offset = Math.min(offset + size, bytes.length);
    }
    pieces.push(bytes.subarray(offset));

    expect(pieces.finish()).toEqual(whole.finish());
  });

  it("writes an empty waveform for files without audio", () => {
    expect(read(new PeakBuilder().finish())).toMatchObject({ magic: "PEK1", count: 0, peaks: [] });
  });
});
