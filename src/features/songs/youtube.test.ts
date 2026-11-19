import { describe, expect, it } from 'vitest';
import { youtubeId } from './youtube';

describe('youtubeId', () => {
  it.each([
    'https://www.youtube.com/watch?v=abcdefghijk',
    'https://youtube.com/watch?v=abcdefghijk&t=42s&list=PL123',
    'https://m.youtube.com/watch?v=abcdefghijk',
    'https://music.youtube.com/watch?v=abcdefghijk',
    'https://youtu.be/abcdefghijk?si=xyz',
    'https://www.youtube.com/shorts/abcdefghijk',
    'https://www.youtube.com/embed/abcdefghijk',
    '  abcdefghijk  ',
  ])('reads %s', (link) => {
    expect(youtubeId(link)).toBe('abcdefghijk');
  });

  it.each(['', 'not a link', 'https://vimeo.com/123456', 'https://www.youtube.com/watch?v=short'])('rejects %s', (link) => {
    expect(youtubeId(link)).toBeNull();
  });
});
