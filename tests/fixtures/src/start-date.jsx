// Ashby's "When can you start a new role?": the real react-datepicker, typed into as its forms let you, its calendar
// opening with the box. `?format=` is how the site reads a date (dd/MM/yyyy when it isn't American); the page says
// nothing of it, and its language is only "en". What the picker registered is printed into #state.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DatePicker from 'react-datepicker';
import css from 'react-datepicker/dist/react-datepicker.css';

const format = new URLSearchParams(location.search).get('format') || 'MM/dd/yyyy';

function App() {
  const [start, setStart] = useState(null);
  useEffect(() => {
    const pad = (n) => String(n).padStart(2, '0');
    document.getElementById('state').textContent = JSON.stringify({
      start: start && `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
    });
  }, [start]);
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <div className="entry">
        <label htmlFor="_systemfield_name">Legal Name</label>
        <input id="_systemfield_name" name="_systemfield_name" placeholder="Type here..." />
      </div>
      <div className="entry">
        <label htmlFor="start">When can you start a new role?</label>
        <DatePicker
          id="start"
          selected={start}
          onChange={setStart}
          dateFormat={format}
          placeholderText="Pick date..."
        />
      </div>
      <div className="entry">
        <label htmlFor="_systemfield_email">Email</label>
        <input id="_systemfield_email" type="email" placeholder="hello@example.com..." />
      </div>
    </form>
  );
}

const style = document.createElement('style');
style.textContent = css;
document.head.append(style);
createRoot(document.getElementById('root')).render(<App />);
