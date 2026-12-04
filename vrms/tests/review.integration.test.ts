import { effectiveMarks, hoursAgainstTypical, returnNoteFrom, reviewBar, reviewCount, reviewProgress } from '../logic/review';

const issues = [
  { id: 'a', description: 'Brake pads squeal ', review: null },
  { id: 'b', description: 'Left headlight out', review: { mark: 'GOOD' as const, note: null, by: null, at: '2026-12-04T08:00:00Z' } },
];

describe('quick review V2b marks', () => {
  it("takes this phone's marks over the server's, and a cleared mark clears it", () => {
    expect(effectiveMarks(issues, {})).toEqual({ b: 'GOOD' });
    expect(effectiveMarks(issues, { a: 'NOT_FIXED' })).toEqual({ a: 'NOT_FIXED', b: 'GOOD' });
    expect(effectiveMarks(issues, { b: null })).toEqual({});
  });

  it('counts, says the progress and sets the bar', () => {
    const none = reviewCount(issues, {});
    expect(none).toEqual({ good: 0, bad: 0, left: 2, total: 2 });
    expect(reviewProgress(none)).toEqual({ text: '0 of 2 checked', tone: 'muted' });
    expect(reviewBar(none)).toEqual({ returnMain: false, canClose: false, closeLabel: 'Check 2 more to close' });

    const allGood = reviewCount(issues, { a: 'GOOD', b: 'GOOD' });
    expect(reviewProgress(allGood)).toEqual({ text: 'All checked', tone: 'ok' });
    expect(reviewBar(allGood)).toEqual({ returnMain: false, canClose: true, closeLabel: 'Verify and close' });

    const oneBad = reviewCount(issues, { a: 'NOT_FIXED' });
    expect(reviewProgress(oneBad)).toEqual({ text: '1 not fixed', tone: 'bad' });
    expect(reviewBar(oneBad)).toEqual({ returnMain: true, canClose: false, closeLabel: 'Verify and close' });
  });

  it('starts the return note with the issues not fixed', () => {
    expect(returnNoteFrom(issues, { a: 'NOT_FIXED', b: 'GOOD' })).toBe('Not fixed: Brake pads squeal\n');
    expect(returnNoteFrom(issues, { b: 'GOOD' })).toBe('');
  });

  it('flags hours over the typical only when both are known', () => {
    expect(hoursAgainstTypical(2, 1.5).over).toBe(true);
    expect(hoursAgainstTypical(1, 1.5).over).toBe(false);
    expect(hoursAgainstTypical(2, null).over).toBe(false);
  });
});
