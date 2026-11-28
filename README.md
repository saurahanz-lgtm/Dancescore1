# DanceScore

DanceScore is a Firebase-backed competition management application built with Vite, Firebase Authentication, and Cloud Firestore.

## Run locally

Requirements: Node.js 20 or newer and npm.

```powershell
npm install
npm run dev
```

Run the scoring tests and create a production build:

```powershell
npm test
npm run build
```

Vite writes the deployable site to `dist/`.

## Firebase setup

The client configuration is in `js/firebase.js` and points to the `dancescore-7022d` Firebase project. Firebase web configuration is public client configuration, not a server credential. Restrict its API key to the intended Firebase APIs and domains in Google Cloud.

1. In Firebase Console, enable **Authentication → Email/Password**.
2. Confirm the default Cloud Firestore database exists.
3. After reviewing the access policy, deploy Firestore rules and Hosting:

   ```powershell
   firebase use dancescore-7022d
   firebase deploy --only firestore:rules,hosting
   ```

4. Open the hosted site and register the first account.
5. In Firestore Console, open `users/{that account's UID}` and change `role` from `pending` to `admin`. New registrations are pending and cannot access role panels until an admin assigns a role.
6. Everyone uses the same sign-in form. The assigned role selects the panel after sign-in.

Deploying Firestore rules changes access to production data. Review `firestore.rules` and test the policy before deployment. Never promote an account to administrator unless its identity has been verified.

## Workflows

- Email/password sign-in and pending-account approval through one shared login form.
- Role-specific panels and Firestore permissions:
  - **Administrator (`admin`)**: system-wide access and user-role assignment.
  - **Tournament Manager (`tournamentManager`)**: event setup, registrations, adjudicator assignments, QR check-in, results, and publication; cannot change user roles.
  - **Adjudicator (`adjudicator`)**: assigned sessions, judging submissions, sync status, and published results. Existing `judge` profiles continue to work and display as Adjudicator.
  - **Coach (`coach`)**: own couple registrations, pending-registration edits, and published results; cannot see other coaches' entries or approve registrations.
- Competition, category, round, couple, and judge-assignment management.
- Coaches can register couples from their panel; tournament managers approve or update entries from the event-management panel.
- Judge submissions saved as immutable Firestore documents; a judge can submit once per assignment. Firestore local persistence queues writes while offline and synchronizes them when online.
- QR registration tokens are stored as SHA-256 hashes, and check-in consumes each token transactionally.
- Results are calculated from submissions, can be published to the public results page, and can be reviewed in the athlete passport.
- Scoring modes: Skating, AJS, and Breaking.

## Scoring assumptions

Scoring behavior is implemented in `js/scoring.js` and covered by `npm test`. AJS outlier tolerance defaults to 1.2 for championship competitions and 1.5 for world-open competitions. Breaking ballots distribute 20% to each of five criteria. These interpretations reflect the requirements provided for this project and have not been independently certified against current official rulebooks. Confirm the competition's governing rules before using calculated results officially.

## Security and operations

- Firestore rules deny access by default, restrict judge reads to assigned event data, and prohibit updating or deleting judging submissions.
- The initial administrator role must be granted manually in Firestore Console.
- Firebase client persistence stores data in the browser's local storage database; use a trusted device and sign out on shared devices.
- Do not commit Firebase service-account keys or other server credentials. This browser app does not require them.
