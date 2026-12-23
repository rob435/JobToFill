// Real react-selects a page empties again, or the person does with their ×: a country the rules answer, and a desk only
// the AI can. `?late=` empties the name and the country so long (ms) after a file goes in, as a site that reads the CV
// does, while you may be writing the long answer below them. `?cv=no` asks for none, so the boxes are looked after for a
// few seconds only. The page's own state is in #state.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Select from 'react-select';

const query = new URLSearchParams(location.search);
const late = Number(query.get('late') || 0);
const options = (...names) => names.map((name) => ({ value: name, label: name }));
const COUNTRIES = options('Ireland', 'United Kingdom', 'United States');
const DESKS = options('Rates desk', 'Credit desk', 'Equities desk');

function App() {
  const [country, setCountry] = useState(null);
  const [desk, setDesk] = useState(null);
  const [first, setFirst] = useState('');
  const [why, setWhy] = useState('');
  globalThis.empty = () => {
    setCountry(null);
    setFirst('');
    globalThis.emptied = (globalThis.emptied || 0) + 1;
  };
  return (
    <main>
      <h1>Technology Internship</h1>
      <section id="job-description">
        <h2>About the role</h2>
        <p>
          Acme Capital is hiring technology interns for its London office. You will build and test Python services that
          reconcile trades every night, write data quality checks in SQL and explain what broke to the traders and
          engineers who depend on them. You are studying for a degree in computer science.
        </p>
      </section>
      <p>Apply for this job</p>
      <form onSubmit={(e) => e.preventDefault()}>
        {query.get('cv') !== 'no' && (
          <div className="field">
            <label htmlFor="resume">Resume/CV</label>
            <input id="resume" type="file" onChange={() => late && setTimeout(globalThis.empty, late)} />
          </div>
        )}
        <div className="field">
          <label htmlFor="first">First name</label>
          <input id="first" name="first_name" value={first} onChange={(e) => setFirst(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="mail">Email</label>
          <input id="mail" type="email" name="email" />
        </div>
        <div className="field">
          <label htmlFor="country">Country</label>
          <Select inputId="country" options={COUNTRIES} value={country} onChange={setCountry} />
        </div>
        <div className="field">
          <label htmlFor="desk">Which of our desks appeals to you most?</label>
          <Select inputId="desk" classNamePrefix="desk" isClearable options={DESKS} value={desk} onChange={setDesk} />
        </div>
        <div className="field">
          <label htmlFor="why">In your own words, what would you bring to the desk?</label>
          <textarea id="why" rows="6" value={why} onChange={(e) => setWhy(e.target.value)} />
        </div>
      </form>
      <pre id="state">{JSON.stringify({ first, country: country && country.value, desk: desk && desk.value })}</pre>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
