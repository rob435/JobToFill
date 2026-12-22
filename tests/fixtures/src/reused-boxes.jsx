// An application in steps that keeps its boxes from one to the next: React matches them by their place in the list
// (`key={i}`), so the <input> that asked for your first name asks for a referral code on step two, emptied, with another
// label. `?next=` is the word on the button that moves on ("Weiter" on a German site).
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

const next = new URLSearchParams(location.search).get('next') || 'Continue';
const STEPS = [
  [
    ['first_name', 'First name'],
    ['last_name', 'Last name'],
    ['email', 'Email', 'email'],
    ['phone', 'Phone', 'tel'],
    ['city', 'City'],
  ],
  [
    ['referral_code', 'Employee referral code'],
    ['manager', 'Name of your line manager for this programme'],
    ['backup', 'Second email for our newsletter team'],
    ['desk', 'Preferred desk number'],
    ['profile', 'LinkedIn profile URL'],
  ],
];

function App() {
  const [step, setStep] = useState(0);
  const [data, setData] = useState({});
  globalThis.answers = data;
  return (
    <main>
      <h1>Technology Internship</h1>
      <p>Apply for this job. Step {step + 1} of 2</p>
      <form onSubmit={(e) => e.preventDefault()}>
        {STEPS[step].map(([id, label, type = 'text'], i) => (
          <div className="field" key={i}>
            <label htmlFor={id}>{label}</label>
            <input
              id={id}
              name={id}
              type={type}
              value={data[id] || ''}
              onChange={(e) => {
                const { value } = e.target;
                setData((d) => ({ ...d, [id]: value }));
              }}
            />
          </div>
        ))}
        <button type="button" id="next" onClick={() => setStep(1)}>
          {next}
        </button>
      </form>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
