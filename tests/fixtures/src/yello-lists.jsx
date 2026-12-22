// SMBC's application on Yello (smbc.recsolu.com), its markup and its own script: every list is select2 over an empty
// <select>, fed by the server a page at a time. The server calls a choice's words `label`, while select2 reads `text`: the
// page draws the words with templates of its own, and the <option> select2 makes of a choice has a value and no words.
// #state prints what the form would send. ?several: a list that takes several, two of them chosen already.
import jQuery from 'jquery-ui-dist/node_modules/jquery/dist/jquery.js';
import select2Css from 'select2/dist/css/select2.css';

window.jQuery = window.$ = jQuery;
const $ = jQuery;
document.head.append(Object.assign(document.createElement('style'), { textContent: select2Css }));

const YES_NO = [
  { id: 1391, label: 'Yes' },
  { id: 1392, label: 'No' },
];
const OFFICES = [
  { id: 2101, label: 'New York, NY' },
  { id: 2102, label: 'Charlotte, NC' },
  { id: 2103, label: 'Jersey City, NJ' },
];

const text = (id, label, name) => `
  <div lang="en"><div class="control-group" data-condition-target="${id}">
    <label for="${id}" class="required" id="${id}-label">${label}<span class="sr-only"> required</span></label>
    <input type="text" name="application_form[${name}]" id="${id}" class="required" title="${label} is required"
      minlength="0" maxlength="250" data-answer="text" aria-required="true" />
  </div></div>`;
const list = (id, label, type, several = '') => `
  <div lang="en"><div class="control-group ${type}_container" data-condition-target="${id}" data-type="field_input_container">
    <label for="select_${id}" class="required" id="${id}-label">${label}<span class="sr-only"> required</span></label>
    <input type="hidden" name="application_form[answers][${id}]" id="hidden_${id}" data-target="hidden_field" />
    <select name="application_form[answers][${id}]" id="select_${id}" title="${label} is required" class="select2 required"
      data-answer-type="${type}" data-target="select2" data-placeholder=" " aria-required="true" ${several}></select>
  </div></div>`;

const several = new URLSearchParams(location.search).has('several');
document.getElementById('root').innerHTML = `
  <h1>2027 Sales &amp; Trading Summer Analyst Program</h1>
  <form class="form-horizontal" data-target="conditional-form" method="post">
    <div class="section_data">
      ${text(1, 'First Name', 'first_name')}
      ${text(3, 'Last Name', 'last_name')}
      ${text(5, 'Primary Email Address', 'email_address')}
      ${list(245, 'Were you previously employed by SMBC?', 'single_select')}
      ${several ? list(251, 'Which of these offices would you work in?', 'multiple_select', 'multiple') : ''}
    </div>
    <input type="submit" name="commit" value="Continue" class="btn submit btn-large" />
  </form>
  <pre id="state"></pre>`;

const state = { submits: 0, opened: 0 };
const show = () => {
  state.employed = $('#select_245').val();
  state.offices = $('#select_251').val();
  document.querySelector('#state').textContent = JSON.stringify(state);
};

async function start() {
  const { default: select2 } = await import('select2');
  select2(window, jQuery);
  const words = (o) => o.text || o.label;
  $('[data-target=select2]').each(function () {
    const choices = this.id === 'select_245' ? YES_NO : OFFICES;
    const many = $(this).attr('data-answer-type') === 'multiple_select';
    $(this).select2({
      ajax: {
        transport(params, success) {
          const q = String((params.data && params.data.q) || '').toLowerCase();
          const results = choices.filter((c) => c.label.toLowerCase().includes(q)).map((c) => ({ ...c }));
          setTimeout(() => success({ results, more: false }), 200);
        },
        processResults: (data) => ({ results: data.results, pagination: { more: data.more } }),
        delay: 250,
        cache: true,
      },
      width: '100%',
      escapeMarkup: (html) => html,
      placeholder: $(this).attr('data-placeholder'),
      templateResult: words,
      templateSelection: (o) => `<div data-id="${o.id}">${words(o)}</div>`,
      ...(many ? { maximumSelectionLength: 100 } : { allowClear: true }),
    });
  });
  $('.select2-selection, .select2-search__field').each(function () {
    const label = $(this).closest('.control-group').find('label').text();
    $(this).removeAttr('aria-labelledby').attr('aria-label', label);
  });
  // The two offices as select2 takes them from its list.
  if (several)
    for (const data of OFFICES.slice(0, 2))
      $('#select_251')
        .data('select2')
        .trigger('select', { data: { ...data } });
  $('form').on('select2:open', () => (state.opened++, show()));
  $('form').on('change', show);
  document.querySelector('form').addEventListener('submit', (e) => (e.preventDefault(), state.submits++, show()));
  show();
}
start();
