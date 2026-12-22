// Greenhouse's education section (job-boards.greenhouse.io, Tudor Group and Hasbro), with the lists as they are: the
// schools and subjects come from the server a hundred at a time, in the order it keeps them, and a search asks it again
// ("Economics" is 105th of Tudor's subjects, after "Applied Economics"); the degrees and the board's own questions are
// whole in the page. Agentis Capital's list of ten schools is one of its own. The live React state is in #state.
// ?slow=9000&entries=1: a server that takes that long to answer a search, and one education entry; ?down=5: one that
// answers nothing for its first five requests.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Select from 'react-select';
import AsyncSelect from 'react-select/async';
import schools from '../data/schools.json';
import subjects from '../data/subjects.json';

const asked = new URLSearchParams(location.search);
const DELAY = Number(asked.get('slow')) || 200;
let down = Number(asked.get('down')) || 0;
const ENTRIES = Number(asked.get('entries')) || 2;
const opts = (labels) => labels.map((label, i) => ({ label, value: 1000 + i }));
const COUNTRIES = opts(
  'Afghanistan,Albania,Argentina,Australia,Austria,Belgium,Brazil,Canada,Chile,China,Denmark,Egypt,Finland,France,Germany,Ghana,Greece,Hong Kong,India,Ireland,Italy,Japan,Kenya,Malta,Mexico,Nigeria,Norway,Poland,Portugal,Singapore,Spain,United Arab Emirates,United Kingdom,United States'.split(
    ',',
  ),
);
const DEGREES = opts([
  "Associate's Degree",
  "Bachelor's Degree",
  'Doctor of Philosophy (Ph.D.)',
  'High School',
  "Master's Degree",
  'Other',
]);
const TARGETS = opts([
  'Concordia University / John Molson',
  'McGill University / Desautels',
  "Queen's University / Smith",
  'University of Toronto / Rotman',
  'University of Waterloo',
  'Western University / Ivey',
  'York University / Schulich',
]);

window.searches = [];
/** The server's answer to a search: the first hundred that have the words in them. */
const served = (list, name) => (input) =>
  new Promise((resolve) => {
    if (input) window.searches.push(`${name}: ${input}`);
    const q = input.trim().toLowerCase();
    const has = down-- > 0 ? [] : list.filter((o) => o.label.toLowerCase().includes(q)).slice(0, 100);
    setTimeout(() => resolve(has), input ? DELAY : 50);
  });
const SCHOOLS = served(opts([...schools].sort((a, b) => a.localeCompare(b))), 'school');
const SUBJECTS = served(opts(subjects), 'discipline');

function List({ id, label, options, load, value, onChange }) {
  const common = {
    inputId: id,
    instanceId: id,
    classNamePrefix: 'select',
    'aria-labelledby': `${id}-label`,
    placeholder: 'Select...',
    value: value || null,
    onChange,
  };
  return (
    <div className="field-wrapper">
      <label id={`${id}-label`} htmlFor={id} className="label select__label">
        {label}
      </label>
      {load ? <AsyncSelect {...common} defaultOptions loadOptions={load} /> : <Select {...common} options={options} />}
    </div>
  );
}

function App() {
  const [s, set] = useState({});
  const at = (id) => ({ id, value: s[id], onChange: (v) => set((p) => ({ ...p, [id]: v })) });
  return (
    <form id="application-form" className="application--form" onSubmit={(e) => e.preventDefault()}>
      <label htmlFor="first_name">First Name</label>
      <input id="first_name" autoComplete="given-name" />
      <label htmlFor="email">Email</label>
      <input id="email" autoComplete="email" />
      <div className="education--container">
        <h3>Education</h3>
        {Array.from({ length: ENTRIES }, (_, i) => (
          <div className="education--form" key={i}>
            <List {...at(`school--${i}`)} label="School" load={SCHOOLS} />
            <List {...at(`degree--${i}`)} label="Degree" options={DEGREES} />
            <List {...at(`discipline--${i}`)} label="Discipline" load={SUBJECTS} />
          </div>
        ))}
      </div>
      <List {...at('question_1')} label="Where are you currently based?" options={COUNTRIES} />
      <List
        {...at('question_2')}
        label="Which university are you currently enrolled in, or from which institution did you receive your most recent degree?"
        options={TARGETS}
      />
      <label htmlFor="resume">Resume/CV</label>
      <input id="resume" type="file" />
      <button type="submit">Submit application</button>
      <pre id="state">{JSON.stringify(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v && v.label])))}</pre>
    </form>
  );
}

createRoot(document.getElementById('root')).render(<App />);
