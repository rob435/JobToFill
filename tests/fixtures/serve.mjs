// Static server for the fixture pages. Used by the E2E tests and by `npm run demo`
// to try the extension by hand: open http://localhost:8080/ after loading it unpacked.
import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const dir = path.dirname(fileURLToPath(import.meta.url));

// build/<name>.js is src/<name>.jsx bundled on first request (pages that use real widget libraries: React, Vue,
// jQuery plugins). A stylesheet imported there is its text (`import css from 'select2/dist/css/select2.css'`, then
// put into a <style>), and the fonts and images it names are inlined.
const bundles = new Map();
const require = createRequire(import.meta.url);
function bundle(name) {
  if (!bundles.has(name)) {
    bundles.set(
      name,
      build({
        entryPoints: [path.join(dir, 'src', name + '.jsx')],
        bundle: true,
        write: false,
        format: 'iife',
        jsx: 'automatic',
        define: {
          'process.env.NODE_ENV': '"production"',
          __VUE_OPTIONS_API__: 'true',
          __VUE_PROD_DEVTOOLS__: 'false',
          __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
        },
        // Vue templates written as strings need the build that compiles them.
        alias: { vue: require.resolve('vue/dist/vue.esm-bundler.js') },
        loader: {
          '.css': 'text',
          '.woff': 'dataurl',
          '.woff2': 'dataurl',
          '.ttf': 'dataurl',
          '.eot': 'dataurl',
          '.png': 'dataurl',
          '.gif': 'dataurl',
          '.svg': 'dataurl',
        },
        minify: true,
        logLevel: 'silent',
      }).then((r) => r.outputFiles[0].contents),
    );
  }
  return bundles.get(name);
}
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.pdf': 'application/pdf',
};

/** The day so many days from today, as a posting writes one: "2027-01-15". */
export const inDays = (days) => new Date(Date.now() + days * 86400e3).toISOString().slice(0, 10);

export function serve(port = 0) {
  const server = http.createServer(async (req, res) => {
    // A form sent here (iCIMS's résumé box sends its whole page) comes back as the page it asked for.
    req.resume();
    const url = new URL(req.url, 'http://x');
    let file = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    // iCIMS's own addresses (…/jobs/93127/summer-2027-software-engineer-intern/candidate): its portal's page, or with
    // ?in_iframe=1 the step that page frames.
    const icims = file.match(/^jobs\/\d+\/[\w-]+\/(login|candidate|questions)$/);
    if (icims) file = url.searchParams.get('in_iframe') === '1' ? `icims-${icims[1]}.html` : 'icims.html';
    // …and one whose description is only on the application itself, half filled in (what the AI is never sent).
    if (/^\/jobs\/93128\/[^/]+\/questions$/.test(url.pathname)) file = 'unsent-application.html';
    // Greenhouse's questionnaire a recruiter emails after the application (/application_form/{token}).
    if (/^application_form\/[0-9a-f]+$/.test(file)) file = 'greenhouse-questionnaire.html';
    // Teamtailor's list of jobs (/jobs?department=…) and one job's own page (/jobs/8832270-technology-internship-2027).
    if (/^jobs(\/\d+-[\w-]+)?$/.test(file)) file = 'jobs-list.html';
    // …and one of another site's that has closed (/vacancies/8360237-graduate-trading-analyst).
    if (/^vacancies\/\d+-[\w-]+$/.test(file)) file = 'pages/closed-posting.html';
    // A SuccessFactors classic site's application after Apply (/portalcareer?_s.crb=…, a session token alone).
    if (file === 'portalcareer') file = 'successfactors-apply.html';
    if (file.includes('..')) {
      res.writeHead(400).end();
      return;
    }
    try {
      if (file === 'index.html') {
        const pages = (await readdir(dir)).filter((f) => f.endsWith('.html'));
        res.writeHead(200, { 'content-type': TYPES['.html'] });
        res.end(
          `<!doctype html><title>JobToFill demo forms</title><style>body{font:15px system-ui;margin:40px}</style><h1>JobToFill demo forms</h1><ul>${pages.map((p) => `<li><a href="${p}">${p}</a></li>`).join('')}</ul>`,
        );
        return;
      }
      const built = file.match(/^build\/([\w-]+)\.js$/);
      let body = built ? await bundle(built[1]) : await readFile(path.join(dir, file));
      // A closing day still to come, whenever the tests run (letters/posting-closing.html).
      if (file.endsWith('-closing.html')) body = String(body).replace(/%in (\d+) days%/g, (_, days) => inDays(days));
      const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' };
      // csp-*.html pages get a strict policy, like many real application sites.
      if (file.startsWith('csp-'))
        headers['content-security-policy'] =
          "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'";
      res.writeHead(200, headers);
      res.end(body);
    } catch (err) {
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = +process.env.PORT || 8080;
  await serve(port);
  console.log(`Demo forms on http://localhost:${port}/`);
}
