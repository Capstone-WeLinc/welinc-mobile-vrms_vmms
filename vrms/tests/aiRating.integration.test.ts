import { myRating } from '../logic/aiRating';

const at = (updatedAt: string) => ({ helpful: true, rating: 4, comment: null, updatedAt });

it('shows the newer of the server and phone ratings, or the one there is', () => {
  const [older, newer] = [at('2026-12-03T00:00:00.000Z'), at('2026-12-04T00:00:00.000Z')];
  expect(myRating(older, newer)).toBe(newer);
  expect(myRating(newer, older)).toBe(newer);
  expect(myRating(undefined, older)).toBe(older);
  expect(myRating(null, undefined)).toBeNull();
});
