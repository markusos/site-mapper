/**
 * Run the crawler on small local sites, and compare the boxes and the lines in the map.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { execFile } = require('node:child_process');

const html = (title, ...links) => ({
    type: 'text/html; charset=utf-8',
    body: `<!doctype html><title>${title}</title>${links.map((link) => `<a href="${link}">x</a>`).join('')}`,
});
const redirect = (location) => ({ status: 301, location });

// Start a site. "pages" has a response for each path. A path that is not there gets the status 404.
async function serve(t, pages) {
    const server = http.createServer((request, response) => {
        const { status = 200, type, location, body } = pages[request.url.split('?')[0]] || { status: 404 };
        response.writeHead(status, { ...(type && { 'content-type': type }), ...(location && { location }) });
        response.end(body);
    });
    await new Promise((resolve) => server.listen(0, resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    return `http://localhost:${server.address().port}`;
}

function run(...args) {
    return new Promise((resolve) => {
        execFile(process.execPath, [`${__dirname}/sitemap.js`, ...args], (error, stdout, stderr) => {
            resolve({ code: error ? error.code : 0, stdout, stderr });
        });
    });
}

// Return the label of each path, and the lines as "/from -> /to".
async function map(origin, path = '/', ...options) {
    const { code, stdout, stderr } = await run(origin + path, ...options);
    assert.equal(code, 0, stderr);
    const dot = stdout.replaceAll(origin, '');
    const boxes = [...dot.matchAll(/^ {2}"(.*?)" \[label="(.*?)\\l", tooltip/gm)];
    const lines = [...dot.matchAll(/^ {2}"(.*?)" -> "(.*?)";/gm)];
    return {
        dot,
        labels: Object.fromEntries(boxes.map(([, url, label]) => [url, label])),
        paths: boxes.map(([, url]) => url).sort(),
        lines: lines.map(([, from, to]) => `${from} -> ${to}`).sort(),
    };
}

test('A loop of links does not stop the tool', async (t) => {
    const origin = await serve(t, {
        '/': html('Home', '/blog/one'),
        '/blog/one': html('One', '/blog/', '/'),
        '/blog/': html('Blog', '/blog/one', '/blog/two'),
        '/blog/two': html('Two'),
    });
    const { lines } = await map(origin);
    assert.deepEqual(lines, ['/ -> /blog/one', '/blog/ -> /blog/two', '/blog/one -> /blog/']);
});

test('The line comes from the page above in the address', async (t) => {
    const origin = await serve(t, {
        '/': html('Home', '/blog/one', '/blog/'),
        '/blog/one': html('One'),
        '/blog/': html('Blog', '/blog/one'),
    });
    const { lines } = await map(origin);
    assert.deepEqual(lines, ['/ -> /blog/', '/blog/ -> /blog/one']);
});

test('The start page can redirect to a different origin', async (t) => {
    const origin = await serve(t, { '/': html('Home', '/a'), '/a': html('A') });
    const old = await serve(t, { '/': redirect(`${origin}/`) });
    const { code, stdout } = await run(`${old}/`);
    assert.equal(code, 0);
    assert.ok(stdout.includes(`"${origin}/" -> "${origin}/a"`));
    assert.ok(!stdout.includes(old));
});

test('The start page can redirect to a page below it', async (t) => {
    const origin = await serve(t, { '/': redirect('/en/'), '/en/': html('Home', '/about'), '/about': html('About') });
    const { lines } = await map(origin);
    assert.deepEqual(lines, ['/en/ -> /about']);
});

test('A path with incorrect encoding is in the map', async (t) => {
    const origin = await serve(t, { '/': html('Home', '/100%', '/caf%C3%A9'), '/100%': html(''), '/caf%C3%A9': html('') });
    const { labels } = await map(origin);
    assert.deepEqual(labels, { '/': 'Home', '/100%': '/100%', '/caf%C3%A9': '/café' });
});

test('A dot in the path does not make a page a file', async (t) => {
    const paths = ['/docs/v1.10', '/user/john.doe', '/wiki/node.js', '/x.aspx'];
    const pages = Object.fromEntries(paths.map((path) => [path, html(path)]));
    const origin = await serve(t, { '/': html('Home', ...paths, '/file.pdf', '/photo.JPG'), ...pages });
    assert.deepEqual((await map(origin)).paths, ['/', ...paths]);
});

test('Each form of the start address gives the same map', async (t) => {
    const project = html('Project', '/project/', '/project/index.html', '/project/one', '/project2/x', '/');
    const origin = await serve(t, {
        '/': html('Home'),
        '/project': redirect('/project/'),
        '/project/': project,
        '/project/index.html': project,
        '/project/one': html('One', '/project'),
        '/project2/x': html('Other'),
    });
    for (const path of ['/project/', '/project', '/project/index.html', '/project/?a=1#b']) {
        const { paths, lines } = await map(origin, path);
        assert.deepEqual(paths, ['/project/', '/project/one'], path);
        assert.deepEqual(lines, ['/project/ -> /project/one'], path);
    }
});

test('A start address without a slash does not include a similar folder', async (t) => {
    const origin = await serve(t, {
        '/project': html('Project', '/project/one', '/project2/x'),
        '/project/one': html('One'),
        '/project2/x': html('Other'),
    });
    assert.deepEqual((await map(origin, '/project')).paths, ['/project', '/project/one']);
});

test('A redirect leads to the final page', async (t) => {
    const other = await serve(t, { '/': html('Other site') });
    const origin = await serve(t, {
        '/': html('Home', '/home', '/old', '/a', '/outside'),
        '/home': redirect('/'),
        '/old': redirect('/new'),
        '/a': html('A', '/new', '/old', '/older'),
        '/older': redirect('/new'),
        '/new': html('New', '/new/b', '/old'),
        '/new/b': html('B'),
        '/outside': redirect(`${other}/`),
    });
    const { paths, lines } = await map(origin);
    assert.deepEqual(paths, ['/', '/a', '/new', '/new/b']);
    assert.deepEqual(lines, ['/ -> /a', '/ -> /new', '/new -> /new/b']);
    const all = await map(origin, '/', '--all-links');
    assert.deepEqual(all.lines, ['/ -> /a', '/ -> /new', '/a -> /new', '/new -> /new/b']);
});

test('A redirect to a page that is already in the map adds no box', async (t) => {
    const origin = await serve(t, { '/': html('Home', '/new', '/old'), '/new': html('New'), '/old': redirect('/new') });
    const { paths, lines } = await map(origin);
    assert.deepEqual(paths, ['/', '/new']);
    assert.deepEqual(lines, ['/ -> /new']);
});

test('A response that is not HTML is not in the map', async (t) => {
    const origin = await serve(t, {
        '/': html('Home', '/data', '/image', '/download', '/missing', '/xhtml'),
        '/data': { type: 'application/json', body: '{}' },
        '/image': { type: 'image/png', body: 'x' },
        '/download': { type: 'application/zip', body: 'x' },
        '/xhtml': { type: 'application/xhtml+xml', body: '<html xmlns="http://www.w3.org/1999/xhtml"/>' },
    });
    assert.deepEqual((await map(origin)).paths, ['/', '/xhtml']);
});

test('The tool fails if the start page fails', async (t) => {
    const origin = await serve(t, { '/data': { type: 'application/json', body: '{}' } });
    for (const path of ['/missing', '/data']) {
        const { code, stdout, stderr } = await run(origin + path);
        assert.equal(code, 1);
        assert.equal(stdout, '');
        assert.match(stderr, /Failed to load/);
    }
});

test('--max-depth must be an integer of 0 or more', async (t) => {
    for (const option of [['--max-depth', 'abc'], ['--max-depth=-1'], ['--max-depth', '-1'], ['--max-depth', '1.5'], ['--max-depth=']]) {
        const { code, stdout, stderr } = await run('http://localhost/', ...option);
        assert.equal(code, 1);
        assert.equal(stdout, '');
        assert.match(stderr, /Usage:/);
    }
    const origin = await serve(t, { '/': html('Home', '/a'), '/a': html('A', '/b'), '/b': html('B') });
    assert.deepEqual((await map(origin, '/', '--max-depth', '0')).paths, ['/']);
    assert.deepEqual((await map(origin, '/', '--max-depth', '1')).paths, ['/', '/a']);
});

test('Pages that differ only in the query are one page', async (t) => {
    const origin = await serve(t, { '/': html('Home', '/item?id=1', '/item?id=2'), '/item': html('Item') });
    assert.deepEqual((await map(origin)).paths, ['/', '/item']);
});

test('Titles do not repeat the name of the site', async (t) => {
    const origin = await serve(t, {
        '/': html('Home - S', '/part', '/other'),
        '/part': html('Part 1 - Intro - S'),
        '/other': html('Well-known | Other'),
    });
    assert.deepEqual((await map(origin)).labels, { '/': 'Home', '/part': 'Part 1 - Intro', '/other': 'Well-known | Other' });
    const single = await serve(t, { '/': html('Only - Page') });
    assert.deepEqual((await map(single)).labels, { '/': 'Only - Page' });
});

test('A long title is shorter in the box, and complete in the tooltip', async (t) => {
    const origin = await serve(t, { '/': html('L'.repeat(600)) });
    const { labels, dot } = await map(origin);
    assert.equal(labels['/'], `${'L'.repeat(79)}…`);
    assert.ok(dot.includes(`tooltip="${'L'.repeat(600)} (/)"`));
    assert.ok(dot.includes('width=8.40'));
});
