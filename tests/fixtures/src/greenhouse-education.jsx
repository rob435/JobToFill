// Greenhouse's education section (job-boards.greenhouse.io, Tudor Group and Hasbro), with the lists as they are: the
// schools and subjects come from the server a hundred at a time, in the order it keeps them, and a search asks it again
// ("Economics" is 105th of Tudor's subjects, after "Applied Economics"); the degrees and the board's own questions are
// whole in the page. Agentis Capital's list of ten schools is one of its own. The live React state is in #state.
// ?slow=9000&entries=1: a server that takes that long to answer a search, and one education entry; ?down=5: one that
// answers nothing for its first five requests.
// ?other=School Not Listed: what the list of schools has for one it lacks (Pinterest's has that and no "Other"; ?other=
// none at all); ?add: the section's own "Add another", as the board draws it. ?race: Harris Associates' Race/Ethnicity, its
// label inside the box drawn round the list, which is a line taller with an answer in it. ?office: Tudor's own question on
// where, a list that takes several over "Choose one of our office locations." (?office=any: over nothing).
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
const listed = asked.has('other')
  ? [...schools.filter((s) => s !== 'Other'), asked.get('other')].filter(Boolean)
  : schools;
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

const RACES = opts([
  'Asian (Not Hispanic or Latino): A person having origins in any of the original peoples of the Far East, Southeast Asia or the Indian Subcontinent.',
  'Black or African American (Not Hispanic or Latino): A person having origins in any of the black racial groups of Africa.',
  'White (Not Hispanic or Latino): A person having origins in any of the original peoples of Europe, the Middle East or North Africa.',
  "I don't wish to answer",
]);

const OFFICES = opts(['New York, NY', 'Stamford, CT', 'London, United Kingdom', 'Singapore']);

window.searches = [];
/** The server's answer to a search: the first hundred that have the words in them. */
const served = (list, name) => (input) =>
  new Promise((resolve) => {
    if (input) window.searches.push(`${name}: ${input}`);
    const q = input.trim().toLowerCase();
    const has = down-- > 0 ? [] : list.filter((o) => o.label.toLowerCase().includes(q)).slice(0, 100);
    setTimeout(() => resolve(has), input ? DELAY : 50);
  });
const SCHOOLS = served(opts([...listed].sort((a, b) => a.localeCompare(b))), 'school');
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

// As the board measures it: an 18px label and a 53px list, whose chip fills the first line and leaves its input the second.
const FRAME = {
  outline: '1px solid rgba(38, 38, 38, 0.3)',
  borderRadius: 4,
  paddingTop: 8,
  width: 600,
  font: '16px/19px Arial',
};
const LIST = {
  control: (base) => ({
    ...base,
    border: 0,
    boxShadow: 'none',
    minHeight: 24,
    padding: '2px 8px 8px 16px',
    background: 'none',
  }),
  valueContainer: (base) => ({ ...base, padding: 0 }),
  indicatorsContainer: (base) => ({ ...base, height: 24 }),
  input: (base) => ({ ...base, margin: 0, padding: 0 }),
  multiValue: (base) => ({ ...base, margin: '1px 2px', height: 22 }),
};

function Framed({ id, label, options, value, onChange }) {
  return (
    <div className="select">
      <div className="select__container" style={FRAME}>
        <label
          id={`${id}-label`}
          htmlFor={id}
          className="label select__label"
          style={{ display: 'block', height: 18, padding: '0 16px' }}
        >
          {label}
        </label>
        <Select
          inputId={id}
          instanceId={id}
          isMulti
          classNamePrefix="select"
          aria-labelledby={`${id}-label`}
          placeholder=""
          options={options}
          value={value || null}
          onChange={onChange}
          styles={LIST}
        />
      </div>
    </div>
  );
}

function App() {
  const [s, set] = useState({});
  const [rows, setRows] = useState(ENTRIES);
  const at = (id) => ({ id, value: s[id], onChange: (v) => set((p) => ({ ...p, [id]: v })) });
  return (
    <form id="application-form" className="application--form" onSubmit={(e) => e.preventDefault()}>
      <label htmlFor="first_name">First Name</label>
      <input id="first_name" autoComplete="given-name" />
      <label htmlFor="email">Email</label>
      <input id="email" autoComplete="email" />
      <div className="education--container">
        <h3>Education</h3>
        {Array.from({ length: rows }, (_, i) => (
          <div className="education--form" key={i}>
            <List {...at(`school--${i}`)} label="School" load={SCHOOLS} />
            <List {...at(`degree--${i}`)} label="Degree" options={DEGREES} />
            <List {...at(`discipline--${i}`)} label="Discipline" load={SUBJECTS} />
          </div>
        ))}
        {asked.has('add') && (
          <button type="button" className="btn btn--tertiary add-another-button" onClick={() => setRows((n) => n + 1)}>
            Add another
          </button>
        )}
      </div>
      {asked.has('office') && (
        <div className="field-wrapper">
          <Framed {...at('question_office')} label="What location are you applying for?" options={OFFICES} />
          <div className="body body__secondary">
            <div id="question_office-description" className="question-description">
              {asked.get('office') !== 'any' && <p>Choose one of our office locations.</p>}
            </div>
          </div>
        </div>
      )}
      {asked.has('race') && <Framed {...at('question_race')} label="Race/Ethnicity" options={RACES} />}
      <List {...at('question_1')} label="Where are you currently based?" options={COUNTRIES} />
      <List
        {...at('question_2')}
        label="Which university are you currently enrolled in, or from which institution did you receive your most recent degree?"
        options={TARGETS}
      />
      <label htmlFor="resume">Resume/CV</label>
      <input id="resume" type="file" />
      <button type="submit">Submit application</button>
      <pre id="state">
        {JSON.stringify(
          Object.fromEntries(
            Object.entries(s).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => x.label) : v && v.label]),
          ),
        )}
      </pre>
    </form>
  );
}

createRoot(document.getElementById('root')).render(<App />);
