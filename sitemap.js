/**
 * Site Map Crawler
 *
 * Markus Östberg
 *
 * Crawl a site and print its pages and links as a graph in the DOT format of Graphviz.
 * The graph goes to the standard output, and the progress goes to the standard error.
 */

const { parseArgs } = require('node:util');

const USAGE = `Usage: node sitemap.js <url> [options] > map.dot

  --max-depth <n>      Follow links up to <n> steps from the start page (default: 10)
  --exclude <pattern>  Skip pages with a path that matches this regular expression
  --all-links          Draw each link, not only the shortest way to each page`;

// A link to one of these files is not a link to a page.
const FILE = /\.(?!html?$|php$)[a-z0-9]{2,5}$/i;

// The usual width of a character in the map, in inches.
const CHARACTER_WIDTH = 0.105;

// This runs in the browser. "href" is the full address, also for a relative link.
function getPage() {
    const links = [...document.querySelectorAll('a[href]:not([rel~="nofollow"])')];
    return { title: document.title, links: links.map((link) => link.href) };
}

// Give one address to each page, without the part after "#" or "?". Return null for a link to skip.
function normalize(address, start, exclude) {
    let url;
    try {
        url = new URL(address);
    } catch {
        return null;
    }
    if (url.origin !== start.origin || !url.pathname.startsWith(start.pathname)) return null;
    if (FILE.test(url.pathname) || (exclude && exclude.test(url.pathname))) return null;
    return url.origin + url.pathname.replace(/\/index\.html$/, '/');
}

/**
 * Visit the pages level by level. The first link to a page is then on a shortest way from the start page.
 * Each page has: url, title, links, and parent (the page with the first link to it).
 */
async function crawl(browser, start, { maxDepth, exclude }) {
    const pages = new Map([[start.href, { url: start.href, parent: null, depth: 0, title: '', links: [] }]]);
    const tab = await browser.newPage();

    // A Map also returns the entries that the loop adds.
    for (const page of pages.values()) {
        console.error(`${'  '.repeat(page.depth)}${page.url}`);
        let result;
        try {
            const response = await tab.goto(page.url);
            if (!response.ok()) throw new Error(`Status ${response.status()}`);
            result = await tab.evaluate(getPage);
        } catch (error) {
            console.error(`Failed to load ${page.url}: ${error.message}`);
            page.failed = true;
            continue;
        }

        page.title = result.title;
        const links = result.links.map((link) => normalize(link, start, exclude));
        page.links = [...new Set(links)].filter((link) => link && link !== page.url);
        if (page.depth >= maxDepth) continue;
        for (const url of page.links) {
            if (!pages.has(url)) pages.set(url, { url, parent: page.url, depth: page.depth + 1, title: '', links: [] });
        }
    }
    return [...pages.values()].filter((page) => !page.failed);
}

/**
 * Find the page above each page in the map. This is the page with the longest path that contains
 * the path of the page, for example "/blog/" for "/blog/my-post.html", if it links to the page.
 * If there is no such page, it is the first page with a link to it.
 */
function findParents(pages) {
    const parents = new Map();
    for (const page of pages) {
        if (!page.parent) continue;
        const [above] = pages
            .filter(({ url, links }) => url.endsWith('/') && page.url.startsWith(url) && links.includes(page.url))
            .filter(({ parent }) => parent)
            .sort((a, b) => b.url.length - a.url.length);
        parents.set(page.url, above ? above.url : page.parent);
    }
    return parents;
}

/**
 * Remove the name of the site from the titles, for example " | My site".
 * An ending is the name of the site if more than half of the pages have it.
 */
function shortenTitles(pages) {
    const ending = (title) => (title.match(/\s+[|–—·-]\s+[^|–—·]+$/) || [''])[0];
    const counts = new Map();
    for (const { title } of pages) counts.set(ending(title), (counts.get(ending(title)) || 0) + 1);
    return pages.map((page) => {
        const name = ending(page.title);
        const isSiteName = name && counts.get(name) > pages.length / 2;
        return { ...page, title: isSiteName ? page.title.slice(0, -name.length) : page.title };
    });
}

const quote = (text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// The background is transparent, all text is on a filled shape, and the lines have a middle tone.
// The map then works on a light and on a dark page.
function toDot(pages, allLinks) {
    const parents = findParents(pages);
    const hasChildren = new Set(parents.values());
    const urls = new Set(pages.map(({ url }) => url));
    const lines = [
        'digraph sitemap {',
        '  layout=dot; rankdir=LR; ordering=out; bgcolor=transparent;',
        '  nodesep=0.06; ranksep=0.8; pad=0.03;',
        '  node [shape=box, style="filled,rounded", height=0.3, margin="0.12,0.03", color="#5f94c0",',
        '        fillcolor="#1f3b57", fontcolor=white, fontname="Helvetica,Arial,sans-serif", fontsize=15];',
        '  edge [color="#5f94c0", penwidth=1.3, arrowsize=0.6, tailport=e, headport=w];',
    ];

    // All boxes in a column have the same width, so the lines to them are regular.
    // Graphviz makes a box wider if its text needs more space than this estimate.
    const column = (url) => (parents.has(url) ? column(parents.get(url)) + 1 : 0);
    const widths = [];
    for (const { url, title } of pages) {
        const width = (title || url).length * CHARACTER_WIDTH;
        widths[column(url)] = Math.max(widths[column(url)] || 0, width);
    }

    for (const { url, title } of pages) {
        const path = decodeURI(new URL(url).pathname);
        const attributes = {
            // "\l" aligns the text to the left.
            label: quote(title || path).replace(/"$/, '\\l"'),
            tooltip: quote(path),
            URL: quote(url),
            width: widths[column(url)].toFixed(2),
        };
        // A page with other pages below it has a lighter color.
        if (hasChildren.has(url)) attributes.fillcolor = '"#1976ad"';
        const list = Object.entries(attributes).map(([name, value]) => `${name}=${value}`);
        lines.push(`  ${quote(url)} [${list.join(', ')}];`);
    }
    for (const [url, parent] of parents) {
        if (urls.has(parent)) lines.push(`  ${quote(parent)} -> ${quote(url)};`);
    }
    if (allLinks) {
        lines.push('  edge [constraint=false, penwidth=0.4, tailport=_, headport=_];');
        for (const { url, links } of pages) {
            for (const link of links) {
                if (urls.has(link) && parents.get(link) !== url) lines.push(`  ${quote(url)} -> ${quote(link)};`);
            }
        }
    }
    lines.push('}');
    return lines.join('\n');
}

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            'max-depth': { type: 'string', default: '10' },
            exclude: { type: 'string' },
            'all-links': { type: 'boolean', default: false },
        },
    });
    if (positionals.length !== 1) throw new Error(USAGE);

    const start = new URL(positionals[0]);
    const exclude = values.exclude && new RegExp(values.exclude);
    const browser = await require('puppeteer').launch();
    try {
        const pages = await crawl(browser, start, { maxDepth: Number(values['max-depth']), exclude });
        console.log(toDot(shortenTitles(pages),values['all-links']));
    } finally {
        await browser.close();
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
