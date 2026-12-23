// Private questions in real dropdown libraries, each answered as the page loads, and what those libraries keep of a pick:
// a chip named "Remove item: Quaker" (Choices.js), the option pointed at (Tom Select), a menu's selected class (Ant
// Design), a list of tags as the box's own description (Material UI). With ?review, a review made of their parts.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import Autocomplete from '@mui/material/Autocomplete';
import Chip from '@mui/material/Chip';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Descriptions, Form, Select } from 'antd';
import Choices from 'choices.js';
import TomSelect from 'tom-select';

const of = (list) => list.map((value) => ({ value, label: value }));

function Asked() {
  const [groups, setGroups] = useState(['Black Caribbean', 'Chinese']);
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <p>
        <label htmlFor="first_name">First name</label>
        <input id="first_name" />
      </p>
      <p>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" />
      </p>
      <p>
        <label htmlFor="belief">Religion or belief</label>
        <select id="belief" multiple>
          {['Rastafarian', 'Quaker', 'Hindu'].map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </p>
      <p>
        <label htmlFor="marital">Marital status</label>
        <select id="marital" defaultValue="">
          <option value="">Please choose</option>
          {['Single', 'Separated', 'Widowed'].map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </p>
      <Autocomplete
        multiple
        id="groups"
        options={['White British', 'Black Caribbean', 'Chinese', 'Kurdish']}
        value={groups}
        onChange={(e, v) => setGroups(v)}
        renderInput={(p) => <TextField {...p} label="Which ethnic groups do you belong to?" />}
      />
      <Form.Item label="Sexual orientation" htmlFor="orientation">
        <Select id="orientation" defaultValue="Pansexual" options={of(['Straight', 'Gay or lesbian', 'Pansexual'])} />
      </Form.Item>
      <button type="submit">Next</button>
    </form>
  );
}

const Review = () => (
  <div>
    <h2>Review your application</h2>
    <ListItem>
      <ListItemText primary="Gender" secondary="Transmasculine" />
    </ListItem>
    <Stack>
      <Typography>Ethnic group</Typography>
      <Typography>Kurdish</Typography>
    </Stack>
    <Stack>
      <Typography>Disabilities</Typography>
      <Stack direction="row">
        <Chip label="Fibromyalgia" />
        <Chip label="Tourette’s" />
      </Stack>
    </Stack>
    <Descriptions
      bordered
      column={2}
      items={of(['Leeds', 'Agender', '533014227', 'Zoroastrian']).map(({ value }, i) => ({
        key: i,
        label: ['City', 'Gender identity', 'Passport number', 'Religion'][i],
        children: value,
      }))}
    />
  </div>
);

const review = location.search.includes('review');
flushSync(() => createRoot(document.getElementById('root')).render(review ? <Review /> : <Asked />));
if (!review) {
  new Choices('#belief', { removeItemButton: true }).setChoiceByValue(['Rastafarian', 'Quaker']);
  new TomSelect('#marital', {}).setValue('Widowed');
}
document.body.dataset.ready = '1';
