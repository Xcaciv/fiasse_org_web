// SPDX-License-Identifier: CC-BY-SA-4.0
// In-page reader for the /docs/ Markdown mirror.
//
// Section links on /docs/ point at the raw .md files so agents and crawlers
// can follow them. This script intercepts those links, fetches the Markdown,
// renders it into the page, and tracks the open section in the URL as
// /docs/?s=<file stem>. Modified clicks (Ctrl, Cmd, Shift, middle button)
// keep the default behavior.
//
// The renderer covers the Markdown subset used by the framework documents:
// ATX headings, paragraphs, nested lists, blockquotes, fenced code, pipe
// tables, horizontal rules, emphasis, inline code, links, and autolinks.
// All text is HTML-escaped before inline formatting is applied, and link
// targets are limited to http(s), mailto, fragments, and relative paths.
(function () {
    'use strict';

    var DOCS_PATH = '/docs/';
    var FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;

    var indexEl, readerEl, heroEl, baseTitle;
    var sections = [];      // ordered [{file, title}]
    var slugToFile = {};    // GitHub-style heading slug -> file
    var current = null;
    var requestSeq = 0;

    // ---------- Markdown rendering ----------

    function escapeHtml(s) {
        return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function slugify(text) {
        return text.toLowerCase().trim()
            .replace(/[^\w\s-]/g, '')
            .replace(/\s/g, '-');
    }

    function safeHref(raw) {
        var url = raw.trim();
        if (/^(https?:|mailto:)/i.test(url)) return url;
        if (url.charAt(0) === '#') return url;
        // Relative path: reject anything with a scheme.
        if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
        return url;
    }

    function linkHtml(href, label) {
        var safe = safeHref(href);
        if (safe === null) return label;
        var external = /^https?:/i.test(safe) && safe.indexOf(location.origin + '/') !== 0;
        return '<a href="' + escapeHtml(safe) + '"' +
            (external ? ' target="_blank" rel="noopener"' : '') + '>' + label + '</a>';
    }

    // Formats one run of text that contains no code spans.
    function formatText(text) {
        var tokens = [];
        function stash(html) { tokens.push(html); return '\u0000' + (tokens.length - 1) + '\u0000'; }

        // Links and autolinks are extracted from the raw text so their targets
        // are escaped exactly once.
        text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, href) {
            return stash(linkHtml(href, formatEmphasis(escapeHtml(label))));
        });
        text = text.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi, function (_, href) {
            return stash(linkHtml(href, escapeHtml(href)));
        });

        var out = formatEmphasis(escapeHtml(text));
        return out.replace(/\u0000(\d+)\u0000/g, function (_, i) { return tokens[+i]; });
    }

    function formatEmphasis(s) {
        return s
            .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
            .replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>')
            .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\w)/g, '$1<em>$2</em>')
            .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>');
    }

    function inline(text) {
        var parts = text.split(/(`+)([\s\S]*?[^`])\1(?!`)/);
        var out = '';
        for (var i = 0; i < parts.length; i += 3) {
            out += formatText(parts[i]);
            if (i + 2 < parts.length) out += '<code>' + escapeHtml(parts[i + 2].trim()) + '</code>';
        }
        return out;
    }

    function plain(text) {
        return text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '');
    }

    var LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    var FENCE_RE = /^\s*(```+|~~~+)\s*([\w+-]*)\s*$/;
    var HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
    var HR_RE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
    var TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

    function indentOf(line) {
        var m = /^(\s*)/.exec(line);
        return m[1].replace(/\t/g, '    ').length;
    }

    function isBlockStart(line, next) {
        return HEADING_RE.test(line) || FENCE_RE.test(line) || HR_RE.test(line) ||
            /^\s*>/.test(line) || LIST_RE.test(line) ||
            (/^\s*\|/.test(line) && next !== undefined && TABLE_SEP_RE.test(next));
    }

    function splitRow(line) {
        var s = line.trim();
        if (s.charAt(0) === '|') s = s.slice(1);
        if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
        return s.split(/(?<!\\)\|/).map(function (c) { return c.trim().replace(/\\\|/g, '|'); });
    }

    function renderTable(lines) {
        var head = splitRow(lines[0]);
        var aligns = splitRow(lines[1]).map(function (c) {
            var l = c.charAt(0) === ':', r = c.charAt(c.length - 1) === ':';
            return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
        });
        function cell(tag, text, i) {
            var a = aligns[i] ? ' style="text-align:' + aligns[i] + '"' : '';
            return '<' + tag + a + '>' + inline(text) + '</' + tag + '>';
        }
        var html = '<div class="md-table"><table><thead><tr>' +
            head.map(function (c, i) { return cell('th', c, i); }).join('') + '</tr></thead><tbody>';
        for (var r = 2; r < lines.length; r++) {
            var cells = splitRow(lines[r]);
            html += '<tr>' + head.map(function (_, i) { return cell('td', cells[i] || '', i); }).join('') + '</tr>';
        }
        return html + '</tbody></table></div>';
    }

    function renderList(lines) {
        var first = LIST_RE.exec(lines[0]);
        var base = indentOf(lines[0]);
        var ordered = /\d/.test(first[2]);
        var items = [];
        var item = null;
        var loose = false;
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            var m = LIST_RE.exec(line);
            if (m && indentOf(line) <= base + 1) {
                item = { lines: [m[3]], width: m[1].length + m[2].length + 1 };
                items.push(item);
                continue;
            }
            if (line.trim() === '') {
                var nextNonBlank = lines.slice(i + 1).find(function (l) { return l.trim() !== ''; });
                if (nextNonBlank && LIST_RE.test(nextNonBlank) && indentOf(nextNonBlank) <= base + 1) loose = true;
                item.lines.push('');
                continue;
            }
            // Continuation or nested content: strip up to the marker width.
            var strip = Math.min(indentOf(line), item.width);
            item.lines.push(line.replace(/^\t/, '    ').slice(strip));
        }
        var start = ordered ? parseInt(first[2], 10) : 1;
        var tag = ordered ? 'ol' : 'ul';
        var html = '<' + tag + (ordered && start !== 1 ? ' start="' + start + '"' : '') + '>';
        items.forEach(function (it) {
            var body = renderBlocks(it.lines);
            if (!loose) body = body.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
            html += '<li>' + body + '</li>';
        });
        return html + '</' + tag + '>';
    }

    function renderBlocks(lines) {
        var out = [];
        var i = 0;
        while (i < lines.length) {
            var line = lines[i];
            if (line.trim() === '') { i++; continue; }

            var fence = FENCE_RE.exec(line);
            if (fence) {
                var code = [];
                i++;
                while (i < lines.length && lines[i].trim().indexOf(fence[1]) !== 0) code.push(lines[i++]);
                i++;
                var lang = fence[2] ? ' class="language-' + escapeHtml(fence[2]) + '"' : '';
                out.push('<pre><code' + lang + '>' + escapeHtml(code.join('\n')) + '</code></pre>');
                continue;
            }

            var h = HEADING_RE.exec(line);
            if (h) {
                var level = h[1].length;
                var id = slugify(plain(h[2]));
                out.push('<h' + level + ' id="md-' + escapeHtml(id) + '">' + inline(h[2]) + '</h' + level + '>');
                i++;
                continue;
            }

            if (HR_RE.test(line)) { out.push('<hr>'); i++; continue; }

            if (/^\s*>/.test(line)) {
                var quote = [];
                while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
                out.push('<blockquote>' + renderBlocks(quote) + '</blockquote>');
                continue;
            }

            if (/^\s*\|/.test(line) && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
                var rows = [];
                while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
                out.push(renderTable(rows));
                continue;
            }

            if (LIST_RE.test(line)) {
                var base = indentOf(line);
                var block = [];
                while (i < lines.length) {
                    var l = lines[i];
                    if (l.trim() === '') {
                        var j = i + 1;
                        while (j < lines.length && lines[j].trim() === '') j++;
                        if (j < lines.length && (indentOf(lines[j]) > base || LIST_RE.test(lines[j]) && indentOf(lines[j]) >= base)) {
                            block.push(l); i++; continue;
                        }
                        break;
                    }
                    if (block.length && indentOf(l) <= base && !LIST_RE.test(l) && isBlockStart(l, lines[i + 1])) break;
                    if (block.length && indentOf(l) < base) break;
                    block.push(l); i++;
                }
                out.push(renderList(block));
                continue;
            }

            var para = [];
            while (i < lines.length && lines[i].trim() !== '' && !(para.length && isBlockStart(lines[i], lines[i + 1]))) {
                para.push(lines[i++].trim());
            }
            out.push('<p>' + inline(para.join('\n')).replace(/\n/g, ' ') + '</p>');
        }
        return out.join('\n');
    }

    function renderMarkdown(text) {
        return renderBlocks(text.replace(/\r\n?/g, '\n').split('\n'));
    }

    // ---------- Navigation ----------

    function fileFromUrl(url) {
        if (url.origin !== location.origin) return null;
        if (url.pathname.indexOf(DOCS_PATH) !== 0) return null;
        var name = url.pathname.slice(DOCS_PATH.length);
        return FILE_RE.test(name) ? name : null;
    }

    function stem(file) { return file.replace(/\.md$/, ''); }

    function sectionTitle(file) {
        for (var i = 0; i < sections.length; i++) if (sections[i].file === file) return sections[i].title;
        return stem(file);
    }

    function setStatus(html) {
        readerEl.querySelector('.reader-body').innerHTML = html;
    }

    function pagerHtml(file) {
        var idx = -1;
        for (var i = 0; i < sections.length; i++) if (sections[i].file === file) idx = i;
        if (idx === -1) return '';
        var prev = sections[idx - 1], next = sections[idx + 1];
        var html = '<nav class="reader-pager" aria-label="Section navigation">';
        html += prev ? '<a class="prev" href="./' + escapeHtml(prev.file) + '"><small>Previous</small>' + escapeHtml(prev.title) + '</a>' : '<span></span>';
        html += next ? '<a class="next" href="./' + escapeHtml(next.file) + '"><small>Next</small>' + escapeHtml(next.title) + '</a>' : '<span></span>';
        return html + '</nav>';
    }

    function showIndex(push, hash) {
        requestSeq++; // Drop any section fetch still in flight.
        current = null;
        readerEl.hidden = true;
        indexEl.hidden = false;
        document.body.classList.remove('docs-reading');
        if (heroEl) heroEl.hidden = false;
        document.title = baseTitle;
        if (push) history.pushState({}, '', DOCS_PATH + (hash || ''));
        if (hash) {
            var target = document.getElementById(hash.slice(1));
            if (target) target.scrollIntoView();
        } else {
            window.scrollTo(0, 0);
        }
    }

    function openSection(file, opts) {
        opts = opts || {};
        var seq = ++requestSeq;
        current = file;
        indexEl.hidden = true;
        if (heroEl) heroEl.hidden = true;
        readerEl.hidden = false;
        document.body.classList.add('docs-reading');
        readerEl.querySelector('.reader-source').setAttribute('href', DOCS_PATH + file);
        readerEl.querySelector('.reader-source').setAttribute('download', file);
        readerEl.querySelector('.reader-pager-slot').innerHTML = '';
        setStatus('<p class="reader-status">Loading ' + escapeHtml(sectionTitle(file)) + '…</p>');
        if (opts.push) history.pushState({ file: file }, '', DOCS_PATH + '?s=' + encodeURIComponent(stem(file)) + (opts.hash || ''));
        window.scrollTo(0, 0);

        fetch(DOCS_PATH + file, { headers: { Accept: 'text/markdown, text/plain' }, credentials: 'same-origin' })
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.text();
            })
            .then(function (text) {
                if (seq !== requestSeq) return;
                setStatus(renderMarkdown(text));
                readerEl.querySelector('.reader-pager-slot').innerHTML = pagerHtml(file);
                var h1 = readerEl.querySelector('.reader-body h1, .reader-body h2, .reader-body h3');
                document.title = (h1 ? h1.textContent : sectionTitle(file)) + ' | FIASSE Docs';
                if (opts.hash) {
                    var target = document.getElementById('md-' + opts.hash.slice(1));
                    if (target) target.scrollIntoView();
                }
                var heading = readerEl.querySelector('.reader-body h1, .reader-body h2, .reader-body h3, .reader-body h4');
                if (heading && opts.focus) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
            })
            .catch(function (err) {
                if (seq !== requestSeq) return;
                setStatus('<p class="reader-status">Could not load ' + escapeHtml(file) + ' (' + escapeHtml(err.message) + '). ' +
                    '<a href="' + escapeHtml(DOCS_PATH + file) + '" download>Download the Markdown file</a> instead.</p>');
            });
    }

    // Maps a heading slug from the Abstract's table of contents to the file
    // that holds that heading. Numbered slugs ("3211-analyzability") resolve
    // to the longest known section number that prefixes the digits
    // (S3.2.1). Appendix A lives in the References chapter.
    function fileForSlug(id) {
        if (slugToFile[id]) return slugToFile[id];
        if (/^(appendix-a|a\d)/.test(id)) return knownFile('S10.0.0.md');
        var m = /^(\d+)-/.exec(id);
        if (!m) return null;
        var best = null, bestLen = 0;
        knownFiles().forEach(function (file) {
            var digits = stem(file).slice(1).replace(/(\.0)+$/, '').replace(/\./g, '');
            if (m[1].indexOf(digits) === 0 && digits.length > bestLen) { best = file; bestLen = digits.length; }
        });
        return best;
    }

    function knownFiles() {
        return sections.map(function (s) { return s.file; }).filter(function (f) { return /^S\d/.test(f); });
    }

    function knownFile(file) { return knownFiles().indexOf(file) !== -1 ? file : null; }

    function routeFromLocation() {
        var s = new URLSearchParams(location.search).get('s');
        var file = s ? s + '.md' : null;
        if (file && FILE_RE.test(file)) {
            openSection(file, { hash: location.hash });
        } else {
            showIndex(false, location.hash);
        }
    }

    function onClick(event) {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        var a = event.target.closest('a[href]');
        if (!a || a.hasAttribute('download') || a.target === '_blank') return;
        var url = new URL(a.getAttribute('href'), location.href);

        var file = fileFromUrl(url);
        if (file) {
            event.preventDefault();
            openSection(file, { push: true, hash: url.hash, focus: true });
            return;
        }

        var raw = a.getAttribute('href');
        if (raw.charAt(0) !== '#') {
            // "All sections" link or another link to the index page itself.
            if (current && url.origin === location.origin && url.pathname === DOCS_PATH && !url.search) {
                event.preventDefault();
                showIndex(true, url.hash);
            }
            return;
        }
        var id = raw.slice(1);
        if (!current) return; // Index view: default in-page anchor behavior.

        event.preventDefault();
        var local = document.getElementById('md-' + id);
        if (local && readerEl.contains(local)) {
            history.pushState({ file: current }, '', DOCS_PATH + '?s=' + encodeURIComponent(stem(current)) + '#' + id);
            local.scrollIntoView();
            return;
        }
        var owner = fileForSlug(id);
        if (owner) {
            openSection(owner, { push: true, focus: true, hash: '#' + id });
            return;
        }
        if (document.getElementById(id) && indexEl.contains(document.getElementById(id))) {
            showIndex(true, '#' + id);
        }
    }

    function init() {
        indexEl = document.getElementById('docs-index');
        readerEl = document.getElementById('docs-reader');
        heroEl = document.querySelector('main > .hero');
        if (!indexEl || !readerEl || !window.fetch || !window.history || !history.pushState) return;
        baseTitle = document.title;

        var seen = {};
        document.querySelectorAll('#docs-index a[href$=".md"], .hero a[href$=".md"]').forEach(function (a) {
            var file = fileFromUrl(new URL(a.getAttribute('href'), location.href));
            if (!file) return;
            var num = a.querySelector('.num');
            var name = a.querySelector('.name');
            var title = a.querySelector('b') ? a.querySelector('b').textContent
                : num ? num.textContent + ' ' + (name ? name.textContent : a.textContent.replace(num.textContent, '')).trim()
                : a.textContent.trim();
            if (num) {
                var label = num.textContent + '. ' + (name ? name.textContent : a.textContent.replace(num.textContent, ''));
                slugToFile[slugify(label)] = file;
            }
            if (!seen[file]) { seen[file] = true; sections.push({ file: file, title: title.trim() }); }
        });
        // Abstract and code index are not part of the numbered reading order.
        sections = sections.filter(function (s) { return /^S[1-9]/.test(s.file); })
            .sort(function (a, b) {
                var x = stem(a.file).slice(1).split('.').map(Number), y = stem(b.file).slice(1).split('.').map(Number);
                for (var k = 0; k < 3; k++) if (x[k] !== y[k]) return x[k] - y[k];
                return 0;
            })
            .concat(sections.filter(function (s) { return !/^S[1-9]/.test(s.file); }));
        slugToFile['abstract'] = slugToFile['table-of-contents'] = 'S0.0.0.md';

        document.addEventListener('click', onClick);
        window.addEventListener('popstate', routeFromLocation);
        routeFromLocation();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    // Exposed for tests.
    window.FiasseDocsReader = { renderMarkdown: renderMarkdown };
})();
