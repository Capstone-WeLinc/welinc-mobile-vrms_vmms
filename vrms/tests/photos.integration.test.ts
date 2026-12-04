// VRMS spec 0035, AC-12 and AC-13: the photo group, taken time, resize and Not sent text.
import { keepSignedLink, photoGroupFor, photoResize, photoTakenAt } from "../logic/photos";

describe("photo group (AC-12)", () => {
  it("is Before until work starts and After once it has", () => {
    expect(photoGroupFor(null)).toBe("BEFORE");
    expect(photoGroupFor("2026-12-01T08:00:00.000Z")).toBe("AFTER");
  });
});

describe("photo taken time (AC-12)", () => {
  const returned = new Date("2026-12-02T10:00:00.000Z");

  it("uses the EXIF time with its offset", () => {
    const exif = { DateTimeOriginal: "2026:12:02 15:30:00", OffsetTimeOriginal: "+08:00" };
    expect(photoTakenAt(exif, returned)).toBe("2026-12-02T07:30:00.000Z");
  });

  it("reads an EXIF time without offset in the phone's own zone", () => {
    const exif = { DateTimeOriginal: "2026:12:02 09:15:00" };
    expect(photoTakenAt(exif, returned)).toBe(new Date(2026, 11, 2, 9, 15, 0).toISOString());
  });

  it("falls back to the return time with no, bad or future EXIF", () => {
    expect(photoTakenAt(null, returned)).toBe(returned.toISOString());
    expect(photoTakenAt({ DateTimeOriginal: "yesterday" }, returned)).toBe(returned.toISOString());
    expect(
      photoTakenAt({ DateTimeOriginal: "2027:01:01 00:00:00", OffsetTimeOriginal: "+00:00" }, returned),
    ).toBe(returned.toISOString());
  });
});

describe("photo resize (AC-12)", () => {
  it("brings the long side to 2048 and leaves small photos alone", () => {
    expect(photoResize(4000, 3000)).toEqual({ width: 2048 });
    expect(photoResize(3000, 4000)).toEqual({ height: 2048 });
    expect(photoResize(2048, 1536)).toBeNull();
  });
});

describe('keepSignedLink (R4)', () => {
  const now = Date.parse('2026-12-04T08:00:00Z');
  const link = (se: string, sig: string) => `https://x.blob.core.windows.net/vrms-attachments/t1/a.jpg?se=${encodeURIComponent(se)}&sig=${sig}`;
  it('keeps the shown link for the same file while it is valid', () => {
    expect(keepSignedLink(link('2026-12-04T09:00:00Z', 'a'), link('2026-12-04T09:05:00Z', 'b'), now)).toBe(link('2026-12-04T09:00:00Z', 'a'));
  });
  it('takes the new link when the shown one is about to expire, or the file changed', () => {
    expect(keepSignedLink(link('2026-12-04T08:00:30Z', 'a'), link('2026-12-04T09:05:00Z', 'b'), now)).toBe(link('2026-12-04T09:05:00Z', 'b'));
    expect(keepSignedLink(link('2026-12-04T09:00:00Z', 'a'), 'https://x.blob.core.windows.net/vrms-attachments/t1/b.jpg?se=x', now)).toBe('https://x.blob.core.windows.net/vrms-attachments/t1/b.jpg?se=x');
    expect(keepSignedLink(null, link('2026-12-04T09:00:00Z', 'a'), now)).toBe(link('2026-12-04T09:00:00Z', 'a'));
    expect(keepSignedLink('https://h/p.jpg?sig=a', 'https://h/p.jpg?sig=b', now)).toBe('https://h/p.jpg?sig=b');
  });
});
