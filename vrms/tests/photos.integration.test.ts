// VRMS spec 0035, AC-12 and AC-13: the photo group, taken time, resize and Not sent text.
import { photoGroupFor, photoResize, photoTakenAt, uploadFailureText } from "../logic/photos";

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

describe("Not sent text (AC-13)", () => {
  it("shows the server's cap message and plain reasons otherwise", () => {
    expect(uploadFailureText(409, "This ticket already has 20 After photos.")).toBe(
      "This ticket already has 20 After photos.",
    );
    expect(uploadFailureText(undefined, null)).toMatch(/offline/);
    expect(uploadFailureText(413, null)).toMatch(/too large/);
    expect(uploadFailureText(500, null)).toMatch(/refused/);
  });
});
