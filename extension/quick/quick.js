/*
 * JobToFill — the last quick applies: the letter and CV each made, kept only until "Clear" or the browser closing, a few
 * applications' at most (see store.saveQuickApply). Opened from the popup's "Last quick apply".
 */
import { $, api, download, el } from '../ui/common.js';

const { store } = globalThis.JTF;

const state = { record: null, chosen: '', showing: 'letter', urls: {} };

/** A data URL as a Blob, without fetch (so no CSP rule can get in the way). */
function dataUrlToBlob(dataUrl, fallbackType) {
  const [head, body = ''] = String(dataUrl || '').split(',');
  const type = (/^data:([^;,]+)/.exec(head) || [])[1] || fallbackType;
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function pdfUrl(which) {
  const doc = state.record && state.record[which];
  if (!doc || !doc.pdf) return '';
  if (!state.urls[which]) state.urls[which] = URL.createObjectURL(dataUrlToBlob(doc.pdf, 'application/pdf'));
  return state.urls[which];
}

function show(which) {
  const rec = state.record;
  state.showing = which;
  $('#tab-letter').setAttribute('aria-selected', String(which === 'letter'));
  $('#tab-cv').setAttribute('aria-selected', String(which === 'cv'));
  const doc = rec[which];
  $('#preview').hidden = !doc;
  $('#none').hidden = !!doc;
  $('#none').textContent =
    which === 'cv'
      ? 'No tailored CV was made for this application.'
      : 'No cover letter was written for this application.';
  $('#download-pdf').hidden = !doc;
  $('#download-tex').hidden = !(which === 'cv' && doc && doc.tex);
  const changes = which === 'cv' && doc && doc.changes && doc.changes.length ? doc.changes : [];
  $('#changes').hidden = !changes.length;
  $('#changes-list').replaceChildren(...changes.map((c) => el('li', { textContent: c })));
  if (doc) $('#preview').src = pdfUrl(which) + '#toolbar=0&view=FitH';
}

const FORM_KIND_LABELS = {
  job: 'application',
  checkout: 'checkout',
  account: 'sign-in page',
  questionnaire: 'questionnaire',
  general: 'form',
};

const jobOf = (rec) => [rec.role, rec.company].filter(Boolean).join(' at ') || 'Application';

/** “The job was read from careers.acme.com (412 words)”, with the address a link. */
function readFrom(found) {
  const line = $('#read');
  line.hidden = !found || !found.url;
  if (line.hidden) return;
  let host = found.url;
  try {
    host = new URL(found.url).hostname;
  } catch (err) {
    /* shown as it is */
  }
  const link = el('a', { href: found.url, target: '_blank', rel: 'noopener', textContent: host });
  line.replaceChildren('The job was read from ', link, ` (${found.words} words)`);
}

async function render() {
  for (const url of Object.values(state.urls)) URL.revokeObjectURL(url);
  state.urls = {};
  const kept = await store.getQuickResults();
  // The newest, unless another was chosen (and is still there).
  state.record = kept.find((r) => r.id === state.chosen) || kept[0] || null;
  const rec = state.record;
  $('#which').hidden = kept.length < 2;
  $('#which').replaceChildren(
    ...kept.map((r) => el('option', { value: r.id, textContent: jobOf(r), selected: r === rec })),
  );
  $('#empty').hidden = !!rec;
  $('#result').hidden = !rec;
  $('#clear').hidden = !rec;
  $('#when').textContent = rec
    ? new Date(rec.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '';
  if (!rec) return;
  $('#job').textContent = jobOf(rec);
  readFrom(rec.found);
  let host = '';
  try {
    host = new URL(rec.tabUrl).hostname;
  } catch (err) {
    /* no address */
  }
  // Filled in, never sent: the person still reviews the form and presses Submit.
  const kindWord = FORM_KIND_LABELS[rec.formKind] || 'application';
  $('#site').textContent = host ? `For the ${kindWord} on ${host}` : '';
  const notes = [rec.note];
  if (rec.emptyRequiredCount > 0)
    notes.push(
      `${rec.emptyRequiredCount} required ${rec.emptyRequiredCount === 1 ? 'field' : 'fields'} still empty on the page.`,
    );
  const noteText = notes.filter(Boolean).join(' ');
  $('#note').hidden = !noteText;
  $('#note').textContent = noteText;
  show(rec.letter || !rec.cv ? 'letter' : 'cv');
}

$('#tab-letter').onclick = () => state.record && show('letter');
$('#tab-cv').onclick = () => state.record && show('cv');
$('#download-pdf').onclick = () => {
  const doc = state.record && state.record[state.showing];
  if (doc) download(dataUrlToBlob(doc.pdf, 'application/pdf'), doc.name || `${state.showing}.pdf`);
};
$('#download-tex').onclick = () => {
  const cv = state.record && state.record.cv;
  if (cv && cv.tex)
    download(new Blob([cv.tex], { type: 'application/x-tex' }), (cv.name || 'cv.pdf').replace(/\.pdf$/i, '') + '.tex');
};
$('#clear').onclick = async () => {
  await store.forgetQuickResults(state.record.id);
  await render();
};
$('#which').onchange = (e) => {
  state.chosen = e.target.value;
  render();
};
// A newer quick apply is shown when it comes in while the page is open, unless another was chosen.
api.storage.onChanged.addListener((changes) => changes.quickApply && render());

render();
