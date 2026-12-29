import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBookmarksHtml, serializeBookmarksHtml } from '../extension/lib/bookmarksHtml.js';
import { emptyTree } from '../extension/lib/normalize.js';

test('makes deterministic Netscape HTML and round-trips nested folders and special UTF-8 characters', () => {
  const tree = {
    toolbar: [{ title: 'Café "É" & <investigación>', children: [
      { title: "Niñas' 🏖", url: 'https://example.com/?a="b"&valid=<yes>' },
      { title: 'Subcarpeta', children: [{ title: 'Uno', url: 'https://uno.com/' }] },
    ] }],
    other: [],
    mobile: [{ title: 'Espacio\u00a0duro', url: 'https://m.example/' }],
  };
  const html = serializeBookmarksHtml(tree);
  assert.match(html, /^<!DOCTYPE NETSCAPE-Bookmark-file-1>/);
  assert.match(html, /<DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks Bar/);
  assert.match(html, /Café &quot;É&quot; &amp; &lt;investigación&gt;/);
  assert.match(html, /a=&quot;b&quot;&amp;valid=&lt;yes&gt;/);
  assert.deepEqual(parseBookmarksHtml(html), tree);
  assert.equal(serializeBookmarksHtml(parseBookmarksHtml(html)), html);
});

test('parses browser exports with toolbar markers, localized roots, comments and optional tags', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
  <dl><p>
    <dt><h3 ADD_DATE="123" personal_toolbar_folder='TRUE'>Barre personnelle</h3>
    <dl><p>
      <!-- ignored <A HREF="https://ignored.example/">Ignored</A> -->
      <dt><a icon="data:image/png;base64,abc" href='https://a.example/?x=&quot;1&quot;&amp;y=2' ADD_DATE="234">A&#x20;Á&#33;</a>
      <dd>Descripción
    </dl><p>
    <DT><H3>Marcadores de dispositivos móviles</H3>
    <DL><p><DT><A HREF="https://m.example/">Móvil</A></DL><p>
    <DT><A HREF=https://b.example/>Sueltos</A>
  </dl>`;
  assert.deepEqual(parseBookmarksHtml(html), {
    toolbar: [{ title: 'A Á!', url: 'https://a.example/?x="1"&y=2' }],
    other: [{ title: 'Sueltos', url: 'https://b.example/' }],
    mobile: [{ title: 'Móvil', url: 'https://m.example/' }],
  });
});

test('accepts a valid empty backup and rejects unrelated or incomplete HTML', () => {
  assert.deepEqual(parseBookmarksHtml(serializeBookmarksHtml(emptyTree())), emptyTree());
  assert.deepEqual(parseBookmarksHtml('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL></DL>'), emptyTree());
  assert.throws(() => parseBookmarksHtml('<DL><DT>Otra página</DL>'), /archivo HTML/);
  assert.throws(() => parseBookmarksHtml('<DL><DT><A HREF="https://e.example/">Roto'), /archivo HTML/);
  assert.throws(() => parseBookmarksHtml('<DL><DT><A>Sin URL</A></DL>'), /sin URL/);
});
