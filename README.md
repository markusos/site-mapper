# Site Mapper

A minimal web crawler that maps out all discoverable pages on a given site and prints out dot-file format that can be used to generate a site map graph.

### How to use:

Clone this Git repository:

```
$ git clone git@github.com:markusos/site-mapper.git
```

Install dependencies. You need Node.js 22.12 or newer. On Linux, you also need `unzip`, or the install does not add the browser and shows no error:

```
$ npm install
```

Run the script to crawl your website:

```
$ node sitemap.js https://www.ostberg.dev/ > map.dot
```

The map shows one line to each page. The line comes from the page above it in the address, for example `/blog/` for `/blog/my-post.html`, if that page links to it. If not, the line comes from the first page that links to it.

The map contains the pages in the folder of the start address. If a page redirects, the map shows the final page. Pages that differ only in the query, for example `/list?sort=name` and `/list?sort=date`, are one page. Otherwise, sort and filter links would make many boxes.

Options:

- `--max-depth <n>` follows links up to `n` steps from the start page. The default is 10.
- `--exclude <pattern>` skips the pages with a path that matches a regular expression.
- `--all-links` draws each link between the pages. This is only readable for a small site.

Run the tests on small local sites with:

```
$ npm test
```

If you want to generate a site map graph from the dot-file output you need to have Graphviz installed

```
$ brew install graphviz
```

Run Graphviz on the dot-file with:

```
$ dot -Tsvg map.dot -o sitemap.svg
```

The background of the map is transparent, and the colors work on a light and on a dark page.

Result, with `--exclude '^/(tags/.|page/)'`:

![Site map of ostberg.dev as a tree, with the sections of the site and the posts in each section](sitemap.svg)

### License

The MIT License (MIT)

Copyright (c) 2016 Markus Östberg
