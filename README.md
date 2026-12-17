## Game records

Open **Game Records** from the main menu to create a group or enter an existing group code. When creating a group, leave the custom code field blank for a random code or enter an 8-character code using letters A-H, J-N, P-Z and numbers 2-9. If the code is already in use, choose another. Share the code with the people in your group: anyone with it can view and add games, so treat it like a password. Player statistics combine names case-insensitively; use the same name for each game. Use Refresh to load games added by others.

Game records require the server to be deployed with `FIREBASE_SERVICE_ACCOUNT` set to a Firebase service account JSON string and Firestore enabled. The service account needs permission to read and write the `recordGroups` collection and its `games` subcollections. Without Firestore, the records API returns an error instead of saving temporary data. Deploy both the updated server and the static site to enable records across devices. The client uses the server URL in `js/constants.js`; configure the server's `ORIGIN` environment variable to match the site's origin when hosting elsewhere.

Run the browser checks with `npm ci`, `npx playwright install chromium`, and `npx playwright test`. The records browser tests simulate the API and do not verify a live Firestore deployment.
