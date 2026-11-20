import { describe, expect, it } from 'vitest';
import { htmlToText, splitVersion } from './common';
import { readGuitareTabResults, readGuitareTabSheet } from './guitareTab';
import { readGuitarTabsCCResults, readGuitarTabsCCSheet } from './guitarTabsCC';
import { parseChordSheet } from './sheet';

const gteRow = (artist: string, href: string, title: string, hits: string) => `
  <div class="gt-list__row">
    <div class="gt-list__cell gt-list__cell-subtitle">
      <a href="/e/eagles/" class="gt-link gt-link--secondary" title="${artist}">${artist}</a>
    </div>
    <div class="gt-list__cell gt-list__cell-title">
      <a href="${href}" class="gt-link gt-link--primary" title="${title}">${title}</a>
    </div>
    <div class="gt-list__cell gt-list__cell-meta">
      ${hits} hits
    </div>
  </div>`;

const gtccRow = (band: string, href: string, title: string, type: string) => `
  <tr>
    <td class="serial">04.</td><td></td>
    <td width="35%"><a href="/tabs/e/eagles/">${band}</a></td>
    <td><a href="${href}" class="ryzh22">${title}</a></td>
    <td class="tabrat" align="center"><div class="nrating"></div></td>
    <td class="tabrat t_title" align="center">${type}</td>
  </tr>`;

describe('GuitareTab', () => {
  it('lists chord sheets from a search, most viewed first, skipping tabs', () => {
    const html = gteRow('Eagles', '/e/eagles/5862.html', 'Hotel California tab', '129,157')
      + gteRow('Eagles', '/e/eagles/286856.html', 'Hotel California chords', '112,336')
      + gteRow('Eagles', '/e/eagles/300001.html', 'Hotel California chords (ver 2)', '200,000');
    expect(readGuitareTabResults(html)).toEqual([
      { source: 'GuitareTab', title: 'Hotel California', artist: 'Eagles', url: 'https://www.guitaretab.com/e/eagles/300001.html', version: 2, hits: 200000 },
      { source: 'GuitareTab', title: 'Hotel California', artist: 'Eagles', url: 'https://www.guitaretab.com/e/eagles/286856.html', version: 1, hits: 112336 },
    ]);
  });

  it('reads the sheet and its title from a song page', () => {
    const html = '<title>Hotel California chords with lyrics by Eagles for guitar and ukulele @ Guitaretab</title>'
      + '<pre class="js-tab-fit-to-screen"><span class="js-tab-row">Capo 2</span>\n'
      + '<span class="js-tab-row"><span class="gt-chord js-tab-ch">Am</span>      <span class="gt-chord js-tab-ch">E7</span></span>\n'
      + '<span class="js-tab-row">On a dark desert highway</span></pre>';
    const sheet = readGuitareTabSheet(html, 'https://www.guitaretab.com/e/eagles/286856.html');
    expect(sheet).toMatchObject({ title: 'Hotel California', artist: 'Eagles', capo: 2, source: 'GuitareTab' });
    expect(parseChordSheet(sheet.content)[1]).toEqual({
      kind: 'lyric',
      chunks: [{ chord: 'Am', text: 'On a dar' }, { chord: 'E7', text: 'k desert highway' }],
    });
  });
});

describe('GuitareTab rows written back to back', () => {
  it('splits chord rows from lyric rows and reads German H chords as B', () => {
    const html = '<title>Hotel California chords with lyrics by Eagles for guitar</title><pre class="js-tab-fit-to-screen">'
      + '<div class="js-text-tab" style="display: inline-block"><span class="js-tab-row" style="display: block">'
      + '<span class="gt-chord js-tab-ch">Em</span>                         <span class="gt-chord js-tab-ch">H7</span></span>'
      + '<span class="js-tab-row" style="display: block">On a dark desert highway, cool wind in my hair</span></div></pre>';
    const lines = parseChordSheet(readGuitareTabSheet(html, 'https://www.guitaretab.com/e/eagles/286856.html').content);
    expect(lines).toEqual([{
      kind: 'lyric',
      chunks: [{ chord: 'Em', text: 'On a dark desert highway, c' }, { chord: 'B7', text: 'ool wind in my hair' }],
    }]);
  });
});

describe('GuitarTabs.cc', () => {
  it('lists chord sheets by the searched artist only', () => {
    const html = gtccRow('Eagles', '/tabs/e/eagles/hotel_california_tab.html', 'Hotel California Tab', 'Tab')
      + gtccRow('Eagles', '/tabs/e/eagles/hotel_california_crd.html', 'Hotel California Chords', 'Chords')
      + gtccRow('Eagles', '/tabs/e/eagles/hotel_california_crd_ver_2.html', 'Hotel California (ver 2) Chords', 'Chords')
      + gtccRow('Gipsy Kings', '/tabs/g/gipsy_kings/hotel_california_crd.html', 'Hotel California Chords', 'Chords');
    expect(readGuitarTabsCCResults(html, 'Eagles').map((r) => [r.title, r.version, r.url])).toEqual([
      ['Hotel California', 1, 'https://www.guitartabs.cc/tabs/e/eagles/hotel_california_crd.html'],
      ['Hotel California', 2, 'https://www.guitartabs.cc/tabs/e/eagles/hotel_california_crd_ver_2.html'],
    ]);
  });

  it('reads the longest preformatted block, dropping the chord-shape legend', () => {
    const html = '<title>Eagles - Hotel California Chords &amp; Tabs</title><pre><h3>Hotel California Chords</h3></pre>'
      + "<pre>Tabbed by - Andrew Jackson\nChords\n      EADGBE\n     --------\n<a class='ch'>Bm</a>    224432\n\n"
      + " <a class='ch'>Bm</a>                        <a class='ch'>F#</a>\n On a dark desert highway, cool wind in my hair</pre>";
    const sheet = readGuitarTabsCCSheet(html, 'https://www.guitartabs.cc/tabs/e/eagles/hotel_california_crd.html');
    expect(sheet).toMatchObject({ title: 'Hotel California', artist: 'Eagles', capo: 0, source: 'GuitarTabs.cc' });
    const lines = parseChordSheet(sheet.content);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'lyric', chunks: [{ chord: 'Bm' }, { chord: 'F#' }] });
  });
});

describe('helpers', () => {
  it('turns HTML into text with entities decoded', () => {
    expect(htmlToText('<b>Rock &amp; Roll</b><br/>&#39;n&#x27; more&nbsp;')).toBe("Rock & Roll\n'n' more ");
  });

  it('splits a version number off a title', () => {
    expect(splitVersion('Hotel California (ver 3)')).toEqual({ title: 'Hotel California', version: 3 });
    expect(splitVersion('Hotel California')).toEqual({ title: 'Hotel California', version: 1 });
  });
});
