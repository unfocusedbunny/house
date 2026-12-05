# Database setup (Supabase)

Run the files in order in Supabase → SQL Editor (paste, Run). Each one is safe to run again.

1. `01_items.sql`: the list of things.
2. `02_members.sql`: only the people on the members list can see or change it. Put your real emails in place
   of the examples before running; they never go in this public repo.
3. `03_spots.sql`: your own pins and new names for spots, and categories.
4. `04_hidden_dots.sql`: hiding a spot's dot.
5. `05_moved_and_lent.sql`: who moved each thing, when and from where, and lending. Put your own email in its last-but-one
   line first (the other member gets the second name).
6. `06_exact_place.sql`: where exactly a thing is inside its spot ("Section 3, drawer 2 from the top").

## Login emails with a code

The login box can also take a code from the email, for when an email app has already opened (and used up) the
link, or the link opens in another browser. It's switched off for now (`CODE_IN_EMAIL` in `src/App.tsx`):
Supabase only lets you change its email templates once you send through your own email service (custom SMTP).
Once that's set up:

Supabase → Authentication → Emails → **Magic Link** template → add this line, then Save, and set
`CODE_IN_EMAIL = true`:

```html
<p>Or type this code in the app: <b>{{ .Token }}</b></p>
```
