// Open programmes from Trackr's public tracker lists (api.the-trackr.com).

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

export const FORM_HOSTS = [
  'greenhouse',
  'grnh.se',
  'ashbyhq',
  'lever.co',
  'smartrecruiters',
  'workable',
  'pinpointhq',
  'teamtailor',
  'recruitee',
  'bamboohr',
  'breezy',
  'jobvite',
  'gem.com',
  'rippling',
  'personio',
  'apptrkr',
  'janestreet',
  'deshaw',
  'sig.com',
  'qube-rt',
  'hudsonrivertrading',
  'verition',
  'squarepoint',
  'brevanhoward',
  'revolut',
];

/** Open programmes on Trackr whose application is on a job board that can be read or filled. */
export async function trackrTargets({
  regions = ['UK', 'US'],
  industries = ['Finance', 'Tech', 'Law', 'Engineering'],
  hosts = FORM_HOSTS,
} = {}) {
  require('../../extension/lib/util.js');
  require('../../extension/lib/jobpage.js');
  const D = require('../../extension/lib/discover.js');
  const J = require('../../extension/lib/jobs.js');
  const boards = D.trackrBoards({ regions, industries });
  const results = new Map();
  const today = new Date().toISOString().slice(0, 10);
  const { limited } = await D.readTrackr(boards, fetch, (board, entries) => {
    if (entries) results.set(board.url, entries);
  });
  if (results.size !== boards.length)
    console.warn(`Trackr returned ${results.size} of ${boards.length} lists.${limited ? ' Rate limit reached.' : ''}`);
  const seen = new Set();
  const out = [];
  for (const { region, industry, type, url } of boards) {
    for (const p of results.get(url) || []) {
      const key = J.identity(p?.url);
      if (!key || seen.has(key) || !hosts.some((h) => p.url.includes(h))) continue;
      if (p.openingDate?.slice(0, 10) > today || (p.closingDate && p.closingDate.slice(0, 10) < today)) continue;
      seen.add(key);
      out.push({
        url: p.url,
        company: p.company?.name,
        companyNotes: p.company?.description || '',
        name: p.name,
        region,
        industry,
        type,
      });
    }
  }
  return out;
}
