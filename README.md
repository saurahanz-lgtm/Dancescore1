# DanceScore — Phase 3 UI/UX Prototype

## Run
Extract the ZIP and open `index.html` in a modern browser. A static local server (such as VS Code Live Server) is recommended.

## Included
- Dashboard
- Competitions
- Categories & Rounds (Latin / Standard filter)
- Couples & Entries (search)
- Judge Assignments
- Athlete Performance Passport
- QR Verification (simulated)
- Judge Workspace (recall, ranking, four-component sheets)
- Offline Sync Center
- Results & Rankings
- Public Viewer
- Bilingual preset help assistant (English / Filipino), limited to navigation and system guidance

## Interactions
Navigation, responsive mobile sidebar, modal forms, search and status filtering, category-style filtering, judge-sheet tabs, bilingual preset help assistant, and simulated QR/sync/result feedback.

## Explicit limitations
This is a front-end-only prototype using HTML, CSS, and Vanilla JavaScript. The help assistant uses preset local responses; it is not connected to an AI service and must not advise on judging decisions. It does not connect Firebase, use Authentication/Firestore/Storage/Cloud Functions, access a camera, persist data, implement an actual offline queue, or calculate official results. All displayed names, records, marks, and rankings are sample UI content. The Skating System and any four-component calculation rules are not implemented or validated.

## Phase 4 review corrections
- Added English / Filipino system-navigation assistant with explicit no-scoring-advice boundary.
- Corrected the four-component judging sheet table structure so the status column matches its header.
- Added a visible judge submission workflow guide.
- QR verification, offline synchronization, and result publication remain clearly marked as simulations / review-only.
