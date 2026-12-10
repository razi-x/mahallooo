# Mahallu

With Node.js 22.13 or newer, run `npm ci` and then `npm start`. Open [localhost:3000](http://127.0.0.1:3000). Run `npm run check` to check the JavaScript syntax.

On Windows, after installing dependencies, double-click `Start Mahallu.cmd` to run the app at [localhost:3137](http://127.0.0.1:3137). Keep its window open while using the app.

The initial Admin Portal credentials are `paraladmin` and `004776`. Change them in Account Settings before sharing access. In **Family Directory**, download the CSV template and import up to 250 households per file as UTF-8 CSV or Excel (.xlsx). Excel imports read the first worksheet. Keep home numbers, passwords, and phone numbers formatted as text to preserve leading zeros. Each home number becomes the initial username. An invalid row or duplicate cancels the entire import.

The directory starts empty. In the Admin Portal, import households, add their members, configure any extra fields, then publish an event or announcement. Open Food Tokens and choose Release food tokens to enable applications for an upcoming event or create a new event with food tokens. Each household can apply once per event. Event times and application deadlines use India Standard Time. The Food Tokens view refreshes while open, and its totals, CSV and print views reflect the selected filters.

The app stores records, poster images, and sessions in `data/mahallu.sqlite` by default. Use `MAHALLU_DB` for a different database path, `PORT` for a different port, and `HOST` for a different bind address. For a fresh database, `MAHALLU_ADMIN_USERNAME` and `MAHALLU_ADMIN_PASSWORD` override the initial credentials. When serving through an HTTPS reverse proxy, set `MAHALLU_SECURE_COOKIE=1`. Back up the SQLite database using a SQLite-aware backup or while the server is stopped.

The **Install mobile app** option appears on the sign-in screen and in the portal menu. To install on a phone, open the deployed HTTPS URL in Chrome on Android or Safari on iPhone. The installed app connects to the same server for logins and records.

Download a fresh CSV template after changing a household field. It contains the visible built-in household columns and all custom household columns. Enter Yes or No for checkboxes and use the exact configured dropdown option. Under **Extra Options**, hiding an optional built-in field preserves saved values and removes the field from forms, cards, and templates. Deleting it clears its saved values. A built-in field can be restored later. Deleting a custom field removes the field and its saved values.

Submitting a food token request assigns the event allowance automatically and starts the pass as Verified. Families can download the pass QR image from Food Tokens. In the Admin Portal, select **Food Tokens → Scan food pass**, choose the event, and use the live camera, take a QR photo, or upload an image. A valid QR immediately marks the pass Redeemed. Live camera access requires HTTPS on phones and browser permission.

Admins can search Food Tokens by the pass number shown on a receipt, such as `FT-00017` or `17`. After a programme's configured end time, its passes leave the active list and dashboard totals and appear in **Pass history**. If no end time is set, the programme ends at the end of its event date in IST. Archived passes remain available for export and cannot be redeemed.

The owner signs in through the same Admin Portal. In **Masjids**, the owner can register a Masjid, issue or reset its admin login, grant or revoke admin access, and open its dashboard. New Masjid admin accounts have access disabled until the owner grants it. Revoking access signs the Masjid admin out and blocks further sign-ins. Families sign in with their assigned username and password, which identify their household and Masjid. If multiple households share the same username, give them different passwords so their logins remain distinct.

The owner can also edit a Masjid's display names or delete it from the active directory. Deleting a Masjid signs out its admin and families and stops reminders. The database is retained on the server for recovery.

In the Family Portal, the assigned username is read-only. Families can change their password under **Account Settings**.

On first setup, supply `MAHALLU_OWNER_USERNAME` and `MAHALLU_OWNER_PASSWORD` when starting the server to initialize the owner account. The owner can change the username and password afterward under **Account Settings**. The existing database becomes the first Masjid. The owner registry is stored beside it at `<database path>.platform`, and additional Masjid databases are under `<database path>.masjids/`. Include all of these in backups.

The owner can edit shared branding in **Appearance**. App identity, colors, sign-in imagery, and each caption group save independently. Clearing a caption restores the built-in translation. Use `{appName}` to display the configured name within a caption. Browser and device caches may delay updates to the home-screen icon or name on an existing installation.

Under **Dhikr, Kitab & Quran**, the owner can upload PDFs up to 30 MB with a title and category. Families in every Masjid can read or download those PDFs after signing in. The library files are backed up with the owner registry.

Families can report an existing payment to the Masjid or to a programme accepting donation reports. Admins can confirm, reject, and record donations under **Donations**. The app records payments made outside Mahallu. Under **Messages**, a family can start a private conversation with its Masjid admin and both sides can reply.

On a published programme's date in IST, every household sees it under **Programme reminders**. Households can also enable phone notifications for the current device. The server sends one reminder per programme and device at about 8:00 AM IST, or one hour before an earlier programme when possible. Keep the server running for scheduled delivery. A phone needs the deployed HTTPS address and notification permission. On iPhone, install and open Mahallu from the Home Screen. Set `MAHALLU_PUSH_SUBJECT` to a contact email such as `mailto:admin@your-domain.example` if the owner's username is not a contact email.
