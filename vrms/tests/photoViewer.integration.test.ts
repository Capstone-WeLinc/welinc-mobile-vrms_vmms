import { keepPage, pageLabel, viewerPages } from '../logic/photoViewer';

const stored = (id: string) => ({ id });
const queued = (key: string, group: 'BEFORE' | 'AFTER') => ({ key, group });

describe('viewerPages', () => {
  it('orders Before then After, stored before queued in each', () => {
    const pages = viewerPages([stored('b1')], [stored('a1'), stored('a2')], [queued('qa', 'AFTER'), queued('qb', 'BEFORE')]);
    expect(pages.map((page) => `${page.group}:${page.key}`)).toEqual(['BEFORE:b1', 'BEFORE:qb', 'AFTER:a1', 'AFTER:a2', 'AFTER:qa']);
  });
});

describe('keepPage', () => {
  const pages = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  it('follows the same photo when it moved', () => {
    expect(keepPage(pages, 'c', 0)).toBe(2);
  });
  it('stays near when the photo is gone, and -1 when none are left', () => {
    expect(keepPage(pages, 'gone', 5)).toBe(2);
    expect(keepPage(pages, 'gone', 1)).toBe(1);
    expect(keepPage([], 'a', 0)).toBe(-1);
  });
});

it('labels the page', () => {
  expect(pageLabel(2, 7)).toBe('3 of 7');
});
