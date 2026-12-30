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

// A link to one of these files is not a link to a page. The crawler finds other files by their content type.
const FILE = new RegExp(`\\.(${[
    'png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?',
    'mp3|m4a|wav|ogg|mp4|m4v|mov|avi|mkv|webm',
    'pdf|docx?|xlsx?|pptx?|odt|ods|odp|epub|csv',
    'zip|gz|tgz|bz2|xz|7z|rar|tar|dmg|pkg|exe|msi|iso',
].join('|')})$`, 'i');

// The usual width of a character in the map, in inches.
const CHARACTER_WIDTH = 0.105;

// The largest number of characters in a box. The tooltip shows the full title.
const MAX_LABEL = 80;

// This runs in the browser. "href" is the full address, also for a relative link.
function getPage() {
    const links = [...document.querySelectorAll('a[href]:not([rel~="nofollow"])')];
    return { address: location.href, title: document.title, links: links.map((link) => link.href) };
}

async function load(tab, url) {
    const response = await tab.goto(url);
    if (!response.ok()) throw new Error(`Status ${response.status()}`);
    const type = response.headers()['content-type'];
    if (type && !/html/i.test(type)) throw new Error(`The content type is ${type}`);
    return tab.evaluate(getPage);
}

// Give one address to each page, without the part after "#" or "?".
function normalize(address) {
    const { origin, pathname } = new URL(address);
    return origin + pathname.replace(/\/index\.html$/, '/');
}

/**
 * Find the folder to map, for example "https://example.com/project/". This is the folder of the start
 * address, also if the start page redirects to a page in it, for example from "/" to "/en/".
 * If the start page redirects to a different folder, it is that folder.
 */
function findSite(start, final) {
    const [asked, found] = [start, final].map((address) => new URL(normalize(address)).pathname.replace(/\/?$/, '/'));
    return new URL(final).origin + (found.startsWith(asked) ? asked : found);
}

/**
 * Visit the pages level by level. The first link to a page is then on a shortest way from the start page.
 * Each page has: url, title, links, depth, and parent (the page with the first link to it).
 */
async function crawl(browser, start, { maxDepth, exclude }) {
    const first = { url: start, depth: 0 };
    const queue = [first];
    // This has the page for each address. An address that redirects leads to the final page.
    const pages = new Map([[start, first]]);
    const tab = await browser.newPage();
    let site;

    // Return null for an address that does not belong in the map.
    const pageAddress = (address) => {
        if (!URL.canParse(address)) return null;
        const url = normalize(address);
        const { pathname } = new URL(address);
        const skip = !`${url}/`.startsWith(site) || FILE.test(pathname) || exclude?.test(pathname);
        return skip ? null : url;
    };

    // The loop also visits the pages that it adds to the queue.
    for (const page of queue) {
        // Skip the page if a redirect already led to it.
        if (pages.get(page.url) !== page) continue;

        console.error(`${'  '.repeat(page.depth)}${page.url}`);
        let result;
        try {
            result = await load(tab, page.url);
        } catch (error) {
            const message = `Failed to load ${page.url}: ${error.message}`;
            if (page === first) throw new Error(message);
            console.error(message);
            continue;
        }

        if (page === first) site = findSite(start, result.address);
        const url = page === first ? normalize(result.address) : pageAddress(result.address);
        if (!url) {
            console.error(`Skipped ${page.url}: It redirects to ${result.address}`);
            continue;
        }
        const known = pages.get(url);
        if (known?.loaded) {
            pages.set(page.url, known);
            continue;
        }
        pages.set(url, page);

        const links = [...new Set(result.links.map(pageAddress))].filter(Boolean);
        Object.assign(page, { url, title: result.title, links, loaded: true });
        if (page.depth >= maxDepth) continue;
        for (const link of links) {
            if (pages.has(link)) continue;
            const next = { url: link, parent: page, depth: page.depth + 1 };
            pages.set(link, next);
            queue.push(next);
        }
    }

    // Keep only the links between pages in the map, and use the final address of each page.
    return queue.filter(({ loaded }) => loaded).map((page) => {
        const targets = page.links.map((link) => pages.get(link)).filter((target) => target?.loaded && target !== page);
        return { ...page, parent: page.parent?.url, links: [...new Set(targets.map(({ url }) => url))] };
    });
}

/**
 * Find the page above each page in the map. This is the page with the longest path that contains
 * the path of the page, for example "/blog/" for "/blog/my-post.html", if it links to the page.
 * It must not be further from the start page than the page itself, because the lines could then make a loop.
 * If there is no such page, it is the first page with a link to it.
 */
function findParents(pages) {
    const parents = new Map();
    for (const page of pages) {
        if (!page.parent) continue;
        const [above] = pages
            .filter(({ url, depth }) => url.endsWith('/') && page.url.startsWith(url) && depth <= page.depth)
            .filter(({ links }) => links.includes(page.url))
            .sort((a, b) => b.url.length - a.url.length);
        parents.set(page.url, above ? above.url : page.parent);
    }
    return parents;
}

/**
 * Remove the name of the site from the titles, for example " | My site".
 * An ending starts at the last separator. It is the name of the site if more than half of the pages have it.
 */
function shortenTitles(pages) {
    if (pages.length === 1) return pages;
    const ending = (title) => title.match(/.*(\s[|–—·-]\s.+)$/)?.[1] || '';
    const counts = new Map();
    for (const { title } of pages) counts.set(ending(title), (counts.get(ending(title)) || 0) + 1);
    return pages.map((page) => {
        const name = ending(page.title);
        const isSiteName = name && counts.get(name) > pages.length / 2;
        return { ...page, title: isSiteName ? page.title.slice(0, -name.length) : page.title };
    });
}

const quote = (text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function readablePath(url) {
    const { pathname } = new URL(url);
    try {
        return decodeURI(pathname);
    } catch {
        // A path such as "/100%" is not correct encoded text.
        return pathname;
    }
}

function getLabel({ url, title }) {
    const characters = [...(title || readablePath(url))];
    return characters.length > MAX_LABEL ? `${characters.slice(0, MAX_LABEL - 1).join('')}…` : characters.join('');
}

// The background is transparent, all text is on a filled shape, and the lines have a middle tone.
// The map then works on a light and on a dark page.
function toDot(pages, allLinks) {
    const parents = findParents(pages);
    const hasChildren = new Set(parents.values());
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
    for (const page of pages) {
        const width = getLabel(page).length * CHARACTER_WIDTH;
        widths[column(page.url)] = Math.max(widths[column(page.url)] || 0, width);
    }

    for (const page of pages) {
        const { url, title } = page;
        const path = readablePath(url);
        const attributes = {
            // "\l" aligns the text to the left.
            label: quote(getLabel(page)).replace(/"$/, '\\l"'),
            tooltip: quote(title ? `${title} (${path})` : path),
            URL: quote(url),
            width: widths[column(url)].toFixed(2),
        };
        // A page with other pages below it has a lighter color.
        if (hasChildren.has(url)) attributes.fillcolor = '"#1976ad"';
        const list = Object.entries(attributes).map(([name, value]) => `${name}=${value}`);
        lines.push(`  ${quote(url)} [${list.join(', ')}];`);
    }
    for (const [url, parent] of parents) lines.push(`  ${quote(parent)} -> ${quote(url)};`);
    if (allLinks) {
        lines.push('  edge [constraint=false, penwidth=0.4, tailport=_, headport=_];');
        for (const { url, links } of pages) {
            for (const link of links) {
                if (parents.get(link) !== url) lines.push(`  ${quote(url)} -> ${quote(link)};`);
            }
        }
    }
    lines.push('}');
    return lines.join('\n');
}

function readArguments() {
    try {
        const { values, positionals } = parseArgs({
            allowPositionals: true,
            options: {
                'max-depth': { type: 'string', default: '10' },
                exclude: { type: 'string' },
                'all-links': { type: 'boolean', default: false },
            },
        });
        if (positionals.length !== 1) throw new Error('Give the address of one start page.');
        if (!/^\d+$/.test(values['max-depth'])) throw new Error('--max-depth must be an integer of 0 or more.');
        return {
            start: new URL(positionals[0]).href,
            maxDepth: Number(values['max-depth']),
            exclude: values.exclude && new RegExp(values.exclude),
            allLinks: values['all-links'],
        };
    } catch (error) {
        throw new Error(`${error.message}\n\n${USAGE}`);
    }
}

async function main() {
    const { start, allLinks, ...options } = readArguments();
    const browser = await require('puppeteer').launch();
    try {
        const pages = await crawl(browser, start, options);
        console.log(toDot(shortenTitles(pages), allLinks));
    } finally {
        await browser.close();
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
