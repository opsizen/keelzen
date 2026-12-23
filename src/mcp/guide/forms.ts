import { call, type Topic } from './topic.js';

const quote = call('forms_create', { id: 'quote', kind: 'custom', fields: [{ name: 'phone', type: 'tel', label: 'Phone', required: true }, { name: 'job', type: 'select', label: 'What is it about?', options: ['Brakes', 'Tires'] }] });

export const forms: Topic = {
  id: 'forms',
  title: 'Booking forms and forms of your own',
  before: 'make a form for appointments, or one with other fields than the contact form',
  text: () => `Each form is placed, checked and published like the contact form of the main guide: \`<kz-form name="<id>"></kz-form>\`.

## Appointments

\`forms_create {"preset":"booking"}\` asks for name, phone, email (optional), service, date, time and notes.

- **Service** lists the published entries of item type \`services\` or \`service\` (\`optionsFrom\`), grouped by a \`category\` or \`group\` field,
  else the first select field. A title that repeats in another group is stored as "Group · Title".
- **Times** are those when the business is open, in the site time zone: \`booking.openHours\` is \`"business"\` and follows \`business.hours\`,
  also when they change. Rows like \`[{"day":1,"open":"10:00","close":"17:00"}]\` (0 = Sunday) give a form hours of its own.
- With \`business.hoursUnlisted: "unknown"\` it needs \`booking.closedMessage\` for the days without hours.
- Visits start every 30 minutes, at least 60 minutes and at most 60 days from now. Override any key in the same call or later with
  \`forms_update {"id":"booking","patch":{"booking":{"leadTimeMinutes":120}}}\` (arrays replace whole).

## Own fields

\`${quote}\`

- Field types: text, email, tel, textarea, select, radio, checkbox (with options = multi choice; without = one yes box), date, time,
  datetime, number, hidden (value = placeholder).
- Further keys: placeholder, options [{value,label}], optionsFrom, min, max, step, maxLength, pattern, width ("half" = two per row).
- Localize labels with \`{"en":"…","vi":"…"}\`.
`,
};
