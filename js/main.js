import "../css/app.css";
import QRCode from "qrcode";
import { Html5Qrcode } from "html5-qrcode";
import { auth, db } from "./firebase.js";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "firebase/auth";
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from "firebase/firestore";
import {
  AJS_TOLERANCE_DEFAULTS,
  calculateAjsRound,
  calculateBreakingBattle,
  calculateSkatingDance,
  calculateSkatingElimination,
  calculateSkatingSummary
} from "./scoring.js";
import {
  canAccessPage,
  canManageEvents,
  isAdjudicator,
  normalizeRole,
  roleLabel
} from "./roles.js";

const names = {
  dashboard: "Dashboard",
  competitions: "Competitions",
  categories: "Categories & Rounds",
  couples: "Couples & Entries",
  assignments: "Adjudicator Assignments",
  users: "User Accounts",
  passport: "Performance Passport",
  verification: "QR Verification",
  judge: "Adjudicator Workspace",
  sync: "Offline Sync Center",
  results: "Results & Rankings",
  viewer: "Public Viewer"
};
const collections = ["competitions", "categories", "couples", "rounds", "assignments", "submissions", "results", "publicResults", "users"];
const state = {
  user: null,
  profile: null,
  role: null,
  loadedUid: "",
  data: Object.fromEntries(collections.map(name => [name, []])),
  pendingWrites: 0,
  unsubscribers: [],
  selectedAssignmentId: "",
  selectedRoundId: "",
  calculated: null,
  qrScanner: null
};
const toast = document.getElementById("toast");
const modal = document.getElementById("modal");
const modalBody = document.getElementById("modalBody");
let toastTimer;
let authMode = "signin";
let authFlowInProgress = false;

function notify(message, error = false) {
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 4200);
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function idLabel(id) {
  return escapeHtml(id || "");
}

function records(name) {
  return state.data[name] || [];
}

function displayName(user) {
  return user?.displayName || user?.email || "DanceScore user";
}

function hideGate() {
  document.getElementById("authGate")?.remove();
}

function showGate(content) {
  let gate = document.getElementById("authGate");
  if (!gate) {
    gate = document.createElement("div");
    gate.id = "authGate";
    gate.className = "auth-screen";
    document.body.appendChild(gate);
  }
  gate.innerHTML = content;
}

function renderAuthGate(message = "") {
  const isPending = state.user && state.profile?.role === "pending";
  if (isPending) {
    showGate(`<article class="auth-card"><div class="brand"><b class="logo">D</b><div><strong>DanceScore</strong><small>Account approval</small></div></div><h1>Waiting for access</h1><p>Your account is registered, but an administrator must assign your role before you can access competition data.</p><p class="auth-email">${escapeHtml(state.user.email)}</p><button class="outline wide" data-action="signout">Sign out</button></article>`);
    return;
  }
  showGate(`<article class="auth-card"><div class="brand"><b class="logo">D</b><div><strong>DanceScore</strong><small>Competition Suite</small></div></div><h1>${authMode === "signin" ? "Sign in" : "Create account"}</h1><p>${authMode === "signin" ? "Use one login. Your assigned role opens the correct panel automatically." : "New accounts require administrator approval before a role panel is available."}</p><form id="authForm"><label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="8" autocomplete="${authMode === "signin" ? "current-password" : "new-password"}" required></label>${authMode === "register" ? '<label>Display name<input name="displayName" autocomplete="name" required></label>' : ""}<button class="primary wide" type="submit">${authMode === "signin" ? "Sign in" : "Register"}</button></form><p class="auth-error" role="alert">${escapeHtml(message)}</p><button class="text-button" data-action="toggle-auth">${authMode === "signin" ? "Create an account" : "Already registered? Sign in"}</button><button class="outline wide" data-action="public-view">View published results</button></article>`);
}

function humanAuthError(error) {
  const messages = {
    "auth/invalid-email": "Enter a valid email address.",
    "auth/invalid-credential": "The email or password is incorrect.",
    "auth/email-already-in-use": "An account already uses this email.",
    "auth/weak-password": "Choose a password with at least 8 characters.",
    "auth/too-many-requests": "Too many attempts. Wait and try again."
  };
  return messages[error.code] || error.message || "Authentication failed.";
}

async function handleAuthSubmit(form) {
  const formData = new FormData(form);
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");
  authFlowInProgress = true;
  try {
    const credential = authMode === "signin"
      ? await signInWithEmailAndPassword(auth, email, password)
      : await createUserWithEmailAndPassword(auth, email, password);
    state.user = credential.user;
    const profileRef = doc(db, "users", credential.user.uid);
    const profile = await getDoc(profileRef);
    if (!profile.exists()) {
      await setDoc(profileRef, {
        email,
        displayName: authMode === "register" ? String(formData.get("displayName") || "").trim() : credential.user.displayName || "",
        role: "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else if (authMode === "register") {
      throw new Error("An account profile already exists for this new account. Contact an administrator.");
    }
    authFlowInProgress = false;
    await activateUser(credential.user);
  } catch (error) {
    authFlowInProgress = false;
    console.error("Authentication failed:", error);
    renderAuthGate(humanAuthError(error));
  }
}

async function activateUser(user) {
  state.user = user;
  state.profile = null;
  state.role = null;
  try {
    const profileRef = doc(db, "users", user.uid);
    let profile = await getDoc(profileRef);
    if (!profile.exists()) {
      await setDoc(profileRef, {
        email: user.email || "",
        displayName: user.displayName || "",
        role: "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      profile = await getDoc(profileRef);
    }
    state.profile = profile.data();
    state.role = normalizeRole(state.profile.role);
    state.loadedUid = user.uid;
    if (!canAccessPage(state.role, "dashboard")) {
      renderAuthGate();
      return;
    }
    hideGate();
    subscribeData();
    renderAll();
    go("dashboard");
  } catch (error) {
    console.error("Unable to load account profile:", error);
    renderAuthGate(`Unable to load account profile: ${error.message}`);
  }
}

function stopSubscriptions() {
  state.unsubscribers.forEach(unsubscribe => unsubscribe());
  state.unsubscribers = [];
}

function queryFor(name) {
  const source = collection(db, name);
  if (canManageEvents(state.role)) return source;
  if (name === "publicResults") return source;
  if (state.role === "coach" && name === "couples") return query(source, where("coachUid", "==", state.user.uid));
  if (isAdjudicator(state.role) && name === "assignments") return query(source, where("judgeUid", "==", state.user.uid));
  if (isAdjudicator(state.role) && name === "submissions") return query(source, where("judgeUid", "==", state.user.uid));
  if (isAdjudicator(state.role) && ["competitions", "categories", "couples", "rounds"].includes(name)) {
    return query(source, where("assignedJudgeUids", "array-contains", state.user.uid));
  }
  if (state.role === "coach" && ["competitions", "categories"].includes(name)) return source;
  return null;
}

function subscribeData() {
  stopSubscriptions();
  state.pendingWrites = 0;
  const enabled = canManageEvents(state.role)
    ? collections
    : isAdjudicator(state.role)
      ? ["competitions", "categories", "couples", "rounds", "assignments", "submissions", "publicResults"]
      : state.role === "coach"
        ? ["competitions", "categories", "couples", "publicResults"]
        : ["publicResults"];

  for (const name of enabled) {
    const target = queryFor(name);
    if (!target) continue;
    state.unsubscribers.push(onSnapshot(target, { includeMetadataChanges: true }, snapshot => {
      state.data[name] = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      if (name === "submissions") state.pendingWrites = snapshot.docs.filter(item => item.metadata.hasPendingWrites).length;
      renderAll();
    }, error => {
      console.error(`Unable to load ${name}:`, error);
      notify(`Unable to load ${name}: ${error.message}`, true);
    }));
  }
}

function setNavigationAccess() {
  const groupPages = {
    overview: ["dashboard"],
    competition: ["competitions", "categories", "couples", "assignments"],
    athlete: ["passport", "verification"],
    judging: ["judge", "sync"],
    results: ["results", "viewer"],
    admin: ["users"]
  };
  document.querySelectorAll("#nav [data-page]").forEach(button => {
    button.hidden = !canAccessPage(state.role, button.dataset.page);
  });
  document.querySelectorAll("#nav [data-nav-group]").forEach(group => {
    group.hidden = !groupPages[group.dataset.navGroup].some(page => canAccessPage(state.role, page));
  });
  const profileMarkup = `<span class="avatar">${escapeHtml(displayName(state.user).slice(0, 2).toUpperCase())}</span><div><b>${escapeHtml(state.user ? displayName(state.user) : "Public viewer")}</b><small>${escapeHtml(roleLabel(state.role))}</small></div>`;
  document.querySelector(".profile").innerHTML = state.user
    ? `${profileMarkup}<button class="text-button" data-action="signout">Sign out</button>`
    : profileMarkup;
  document.querySelector(".mode").textContent = navigator.onLine ? "● Connected" : "● Offline";
}

function setPage(id, html) {
  const page = document.getElementById(id);
  if (page) page.innerHTML = html;
}

function button(text, action, attrs = "") {
  return `<button class="primary" data-action="${action}" ${attrs}>${text}</button>`;
}

function table(headers, rows, emptyMessage = "No records yet.", tableId = "") {
  return `<table${tableId ? ` id="${tableId}"` : ""}><thead><tr>${headers.map(header => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}" class="empty">${escapeHtml(emptyMessage)}</td></tr>`}</tbody></table>`;
}

function rowActions(type, item) {
  return `<button class="outline small" data-action="edit" data-type="${type}" data-id="${idLabel(item.id)}">Edit</button><button class="outline small danger" data-action="delete" data-type="${type}" data-id="${idLabel(item.id)}">Delete</button>`;
}

function renderDashboard() {
  const isManager = canManageEvents(state.role);
  const stats = state.role === "coach"
    ? [["My couples", records("couples").length], ["Pending registrations", records("couples").filter(couple => couple.status === "pending").length], ["Published results", records("publicResults").length]]
    : isAdjudicator(state.role)
      ? [["Assignments", records("assignments").filter(item => item.status === "active").length], ["Submitted sheets", records("submissions").length], ["Pending sync", state.pendingWrites]]
      : [["Competitions", records("competitions").length], ["Registered couples", records("couples").length], ["Adjudicators", records("users").filter(user => ["judge", "adjudicator"].includes(user.role)).length], ["Pending sync", state.pendingWrites]];
  const quickLinks = state.role === "coach"
    ? ["couples", "passport", "viewer"]
    : isAdjudicator(state.role)
      ? ["judge", "sync", "passport", "viewer"]
      : ["competitions", "couples", "assignments", "results"];
  const heading = state.role === "coach"
    ? "Coach workspace"
    : isAdjudicator(state.role)
      ? "Adjudicator workspace"
      : state.role === "tournamentManager"
        ? "Tournament management"
        : "System administration";
  setPage("dashboard", `<div class="heading"><div><small>${escapeHtml(roleLabel(state.role).toUpperCase())} PANEL</small><h1>${heading}</h1><p>Welcome, ${escapeHtml(displayName(state.user))}. Your panel shows tools for your assigned role.</p></div>${isManager ? button("+ Create competition", "create", 'data-type="competition"') : state.role === "coach" ? button("+ Register couple", "create", 'data-type="couple"') : ""}</div><div class="stats">${stats.map(([label, count]) => `<article><label>${label}</label><strong>${count}</strong></article>`).join("")}</div><div class="notice">${state.role === "coach" ? "Register your couples and follow entry approval and published results here." : isAdjudicator(state.role) ? "Open your assigned sessions to enter and submit judging sheets." : "Manage competitions, entries, officials, and published results for your event."}</div><div class="shortcuts">${quickLinks.map(id => `<button data-goto="${id}"><b>${names[id]}</b><small>Open ${names[id].toLowerCase()}</small></button>`).join("")}</div>`);
}

function renderCompetitions() {
  const canManage = canManageEvents(state.role);
  const rows = records("competitions").map(item => `<tr><td><b>${escapeHtml(item.name)}</b></td><td>${escapeHtml(item.venue)}</td><td>${escapeHtml(item.startDate)} – ${escapeHtml(item.endDate)}</td><td>${records("couples").filter(couple => couple.competitionId === item.id).length}</td><td><span class="pill blue">${escapeHtml(item.status)}</span></td><td>${canManage ? rowActions("competition", item) : ""}</td></tr>`).join("");
  setPage("competitions", `<div class="heading"><div><small>EVENT MANAGEMENT</small><h1>Competitions</h1><p>Create and manage competition events.</p></div>${canManage ? button("+ Create competition", "create", 'data-type="competition"') : ""}</div><div class="toolbar"><input id="compSearch" placeholder="Search competitions"><select id="compFilter"><option value="">All statuses</option>${["draft", "scheduled", "ongoing", "completed"].map(value => `<option>${value}</option>`).join("")}</select></div><article class="card tablecard">${table(["COMPETITION", "VENUE", "DATES", "ENTRIES", "STATUS", ""], rows, "No competitions configured.", "compTable")}</article>`);
}

function renderCategories() {
  const cards = records("categories").map(item => {
    const competition = records("competitions").find(record => record.id === item.competitionId);
    const rounds = records("rounds").filter(round => round.categoryId === item.id).sort((a, b) => a.order - b.order);
    return `<article class="card cat"><span class="pill blue">${escapeHtml(item.style || "")}</span><h2>${escapeHtml(item.name)}</h2><p>${escapeHtml(item.ageGroup)} · ${escapeHtml(item.grade)}</p><p>${escapeHtml(competition?.name || "Competition not found")}</p><div class="chips">${escapeHtml((item.dances || []).join(" · "))}</div><div class="progresssteps">${rounds.map(round => escapeHtml(round.name)).join(" — ") || "No rounds configured"}</div>${canManageEvents(state.role) ? rowActions("category", item) : ""}</article>`;
  }).join("");
  const rounds = records("rounds").map(round => `<div class="lineitem"><b>${escapeHtml(round.name)}</b><span>${escapeHtml(round.type)} · ${escapeHtml(records("categories").find(category => category.id === round.categoryId)?.name || "")}</span>${canManageEvents(state.role) ? rowActions("round", round) : ""}</div>`).join("");
  setPage("categories", `<div class="heading"><div><small>COMPETITION SETUP</small><h1>Categories & Rounds</h1><p>Configure dance styles, ages, rounds, and recalls.</p></div>${canManageEvents(state.role) ? `<div>${button("+ Add category", "create", 'data-type="category"')} ${button("+ Add round", "create", 'data-type="round"')}</div>` : ""}</div><div class="categorygrid">${cards || '<p class="empty">No categories configured.</p>'}</div><article class="card"><h2>Rounds</h2>${rounds || '<p class="empty">No rounds configured.</p>'}</article>`);
}

function renderCouples() {
  const rows = records("couples").map(item => {
    const category = records("categories").find(record => record.id === item.categoryId);
    const coachEdit = state.role === "coach" && item.coachUid === state.user.uid && item.status === "pending"
      ? `<button class="outline small" data-action="edit" data-type="couple" data-id="${idLabel(item.id)}">Edit</button>`
      : "";
    const managerActions = canManageEvents(state.role)
      ? `${rowActions("couple", item)} <button class="outline small" data-action="make-qr" data-id="${idLabel(item.id)}">QR</button>`
      : "";
    return `<tr><td><b>#${escapeHtml(item.coupleNumber)}</b></td><td>${escapeHtml(item.leader)}</td><td>${escapeHtml(item.follower)}</td><td>${escapeHtml(category?.name || "")}</td><td>${escapeHtml(item.club)}</td><td>${escapeHtml(item.status)}</td><td>${item.checkedIn ? "Checked in" : "Not checked in"}</td><td>${managerActions}${coachEdit}</td></tr>`;
  }).join("");
  setPage("couples", `<div class="heading"><div><small>${state.role === "coach" ? "COACH PANEL" : "REGISTRATION"}</small><h1>${state.role === "coach" ? "My Couples & Entries" : "Couples & Entries"}</h1><p>${state.role === "coach" ? "Register your teams and track entry approval." : "Manage athlete partnerships and event registrations."}</p></div>${canManageEvents(state.role) || state.role === "coach" ? button("+ Register couple", "create", 'data-type="couple"') : ""}</div><div class="toolbar"><input id="coupleSearch" placeholder="Search couple or athlete"></div><article class="card tablecard">${table(["COUPLE", "LEADER", "FOLLOWER", "CATEGORY", "CLUB", "REGISTRATION", "CHECK-IN", ""], rows, "No couples registered.", "coupleTable")}</article>`);
}

function renderAssignments() {
  const rows = records("assignments").map(item => `<tr><td>${escapeHtml(records("users").find(user => user.id === item.judgeUid)?.displayName || item.judgeUid)}</td><td>${escapeHtml(item.panel)}</td><td>${escapeHtml(records("categories").find(category => category.id === item.categoryId)?.name || "")}</td><td>${escapeHtml(records("rounds").find(round => round.id === item.roundId)?.name || "")}</td><td>${escapeHtml(item.status || "active")}</td><td>${escapeHtml(item.id)}</td><td>${canManageEvents(state.role) && item.status === "active" ? `<button class="outline small danger" data-action="revoke-assignment" data-id="${idLabel(item.id)}">Revoke</button>` : ""}</td></tr>`).join("");
  setPage("assignments", `<div class="heading"><div><small>OFFICIALS</small><h1>Adjudicator Assignments</h1><p>Assign adjudicators to event rounds.</p></div>${canManageEvents(state.role) ? button("+ Assign adjudicator", "create", 'data-type="assignment"') : ""}</div><article class="card tablecard">${table(["ADJUDICATOR", "PANEL", "CATEGORY", "ROUND", "STATUS", "ID", ""], rows)}</article>`);
}

function renderUsers() {
  const rows = records("users").map(item => `<tr><td>${escapeHtml(item.displayName)}</td><td>${escapeHtml(item.email)}</td><td><span class="pill ${item.role === "pending" ? "amber" : "blue"}">${escapeHtml(roleLabel(item.role))}</span></td><td><button class="outline small" data-action="edit" data-type="user" data-id="${idLabel(item.id)}">Change role</button></td></tr>`).join("");
  let page = document.getElementById("users");
  if (!page) {
    page = document.createElement("section");
    page.id = "users";
    page.className = "page";
    document.querySelector(".wrap").appendChild(page);
  }
  page.innerHTML = `<div class="heading"><div><small>ADMINISTRATION</small><h1>User Accounts</h1><p>Assign a role to each account. Everyone signs in through the same login form.</p></div></div><article class="card tablecard">${table(["NAME", "EMAIL", "ROLE", "ACTIONS"], rows, "No registered users.")}</article>`;
}

function renderPassport() {
  const coupleOptions = records("couples").map(couple => `<option value="${idLabel(couple.id)}">${escapeHtml(couple.coupleNumber)} — ${escapeHtml(couple.leader)} / ${escapeHtml(couple.follower)}</option>`).join("");
  setPage("passport", `<div class="heading"><div><small>ATHLETE SERVICES</small><h1>Performance Passport</h1><p>Published competition history for a registered couple.</p></div></div><div class="toolbar"><select id="passportCouple"><option value="">Choose couple</option>${coupleOptions}</select></div><article class="card" id="passportHistory"><p>Select a couple to view public results.</p></article>`);
}

function renderVerification() {
  setPage("verification", `<div class="heading"><div><small>IDENTITY & EVENT ACCESS</small><h1>QR Verification</h1><p>Scan an active registration QR code to check in.</p></div></div><div class="twocol"><article class="card"><h2>Camera scanner</h2><div id="qrReader" class="qr-reader"></div><div class="toolbar"><button class="primary" data-action="start-scan">Start camera</button><button class="outline" data-action="stop-scan">Stop camera</button></div><form id="manualQrForm" class="toolbar"><input name="token" autocomplete="off" placeholder="Or enter QR token"><button class="outline">Verify token</button></form><p class="hint">Camera access requires HTTPS and browser permission.</p></article><article class="card"><h2>Verification status</h2><div id="qrResult" class="notice">No token scanned.</div><canvas id="qrCanvas" hidden></canvas></article></div>`);
}

function renderJudge() {
  const assignments = records("assignments").filter(item => item.status === "active");
  const selected = assignments.find(item => item.id === state.selectedAssignmentId) || assignments[0];
  if (selected) state.selectedAssignmentId = selected.id;
  const options = assignments.map(item => `<option value="${idLabel(item.id)}" ${item.id === selected?.id ? "selected" : ""}>${escapeHtml(records("categories").find(category => category.id === item.categoryId)?.name || "Category")} · ${escapeHtml(records("rounds").find(round => round.id === item.roundId)?.name || "Round")}</option>`).join("");
  if (!selected) {
    setPage("judge", `<div class="heading"><div><small>ADJUDICATOR</small><h1>Adjudicator Workspace</h1><p>Your account has no active round assignment.</p></div></div>`);
    return;
  }
  const round = records("rounds").find(item => item.id === selected.roundId);
  const category = records("categories").find(item => item.id === selected.categoryId);
  const competition = records("competitions").find(item => item.id === selected.competitionId);
  const couples = records("couples").filter(item => item.categoryId === selected.categoryId && item.status === "approved");
  const alreadySubmitted = records("submissions").some(item => item.assignmentId === selected.id && item.judgeUid === state.user.uid);
  const mode = competition?.scoringMode || "skating";
  const dances = round?.dances?.length ? round.dances : category?.dances || ["Round"];
  const inputRows = couples.map(couple => {
    if (mode === "skating" && round?.type === "elimination") {
      return `<tr><td>#${escapeHtml(couple.coupleNumber)}</td><td>${escapeHtml(couple.leader)} / ${escapeHtml(couple.follower)}</td><td><input type="checkbox" name="recall" value="${idLabel(couple.id)}"></td></tr>`;
    }
    if (mode === "skating") {
      return `<tr><td>#${escapeHtml(couple.coupleNumber)} · ${escapeHtml(couple.leader)} / ${escapeHtml(couple.follower)}</td>${dances.map(dance => `<td><select required name="rank:${escapeHtml(dance)}:${idLabel(couple.id)}"><option value="">Rank</option>${couples.map((_, index) => `<option value="${index + 1}">${index + 1}</option>`).join("")}</select></td>`).join("")}</tr>`;
    }
    if (mode === "ajs") {
      return `<tr><td>#${escapeHtml(couple.coupleNumber)}</td>${dances.flatMap(dance => ["TQ", "MM", "PS", "CP"].map(criterion => `<td><label class="sr-only">${escapeHtml(dance)} ${criterion}</label><input required name="score:${escapeHtml(dance)}:${idLabel(couple.id)}:${criterion}" type="number" min="0" max="10" step="0.1" placeholder="${criterion}"></td>`)).join("")}</tr>`;
    }
    return `<tr><td>#${escapeHtml(couple.coupleNumber)}</td>${["technique", "vocabulary", "execution", "musicality", "originality"].map(criterion => `<td><select required name="vote:${criterion}"><option value="">Select winner</option>${couples.map(participant => `<option value="${idLabel(participant.id)}">${escapeHtml(participant.coupleNumber)}</option>`).join("")}</select></td>`).join("")}</tr>`;
  }).join("");
  const headers = mode === "skating" && round?.type === "elimination"
    ? ["COUPLE", "LEADER / FOLLOWER", "RECALL"]
    : mode === "skating"
      ? ["COUPLE", ...dances.map(escapeHtml)]
      : mode === "ajs"
        ? ["COUPLE", ...dances.flatMap(dance => ["TQ", "MM", "PS", "CP"].map(criterion => `${escapeHtml(dance)} ${criterion}`))]
        : ["COUPLE", "TECHNIQUE", "VOCABULARY", "EXECUTION", "MUSICALITY", "ORIGINALITY"];
  const quota = Number(round?.recallsRequired || 0);
  const untieVote = mode === "ajs" && ["quarterfinal", "semifinal"].includes(round?.type)
    ? `<label>Advancement tie-break vote (if needed)<select name="untieVote"><option value="">No tie-break vote</option>${couples.map(couple => `<option value="${idLabel(couple.id)}">#${escapeHtml(couple.coupleNumber)}</option>`).join("")}</select></label>`
    : "";
  setPage("judge", `<div class="heading"><div><small>ADJUDICATOR WORKSPACE</small><h1>Enter Judging Marks</h1><p>Each adjudicator may submit one immutable sheet per assignment.</p></div></div><div class="toolbar"><select id="judgeAssignment">${options}</select></div><article class="card session"><div><label>${escapeHtml(competition?.name || "")}</label><h2>${escapeHtml(category?.name || "")}</h2><p>${escapeHtml(round?.name || "")} · ${escapeHtml(mode.toUpperCase())}</p></div><span class="pill ${navigator.onLine ? "green" : "amber"}">${navigator.onLine ? "Online" : "Offline"}</span></article>${alreadySubmitted ? '<div class="notice">A judging sheet has already been submitted for this assignment. Submitted sheets cannot be changed.</div>' : `<article class="card"><form id="judgeSubmission">${mode === "skating" && round?.type === "elimination" ? `<p>Select exactly ${quota} couples to recall.</p>` : ""}${untieVote}<div class="tablecard">${table(headers, inputRows, "No couples registered for this category.")}</div><div class="endrow"><small>Offline submissions use the browser’s local Firestore cache. Avoid shared or unlocked devices.</small><button class="primary" type="submit">Submit judging sheet</button></div></form></article>`}`);
}

function renderSync() {
  const rows = records("submissions").map(item => `<tr><td>${escapeHtml(item.id)}</td><td>${escapeHtml(item.scoringMode)}</td><td>${escapeHtml(item.judgeUid)}</td><td>${escapeHtml(item.roundId)}</td><td><span class="pill ${item.status === "submitted" ? "green" : "amber"}">${escapeHtml(item.status)}</span></td></tr>`).join("");
  setPage("sync", `<div class="heading"><div><small>DEVICE & DATA RELIABILITY</small><h1>Offline Sync Center</h1><p>Firestore persists pending writes locally and synchronizes them when online.</p></div><button class="outline" data-action="retry-sync">Retry sync</button></div><div class="stats"><article><label>Pending writes</label><strong>${state.pendingWrites}</strong></article><article><label>Connection</label><strong>${navigator.onLine ? "Online" : "Offline"}</strong></article><article><label>Submissions</label><strong>${records("submissions").length}</strong></article></div><article class="card tablecard">${table(["SUBMISSION", "MODE", "JUDGE", "ROUND", "STATUS"], rows)}</article>`);
}

function renderResults() {
  const rounds = records("rounds");
  const selected = rounds.find(item => item.id === state.selectedRoundId) || rounds[0];
  if (selected) state.selectedRoundId = selected.id;
  const options = rounds.map(item => `<option value="${idLabel(item.id)}" ${item.id === selected?.id ? "selected" : ""}>${escapeHtml(item.name)} · ${escapeHtml(records("categories").find(category => category.id === item.categoryId)?.name || "")}</option>`).join("");
  const result = state.calculated?.roundId === selected?.id
    ? state.calculated
    : records("results").find(item => item.roundId === selected?.id) || null;
  const rows = result?.ranking
    ? result.ranking.map((id, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(records("couples").find(couple => couple.id === id)?.coupleNumber || id)}</td><td>${Number(result.totals?.[id] ?? result.scoreByCouple?.[id] ?? 0).toFixed(2)}</td></tr>`).join("")
    : result?.placements
      ? Object.entries(result.placements).sort((a, b) => a[1] - b[1]).map(([id, rank]) => `<tr><td>${rank}</td><td>${escapeHtml(records("couples").find(couple => couple.id === id)?.coupleNumber || id)}</td><td>${Number(result.totals?.[id] ?? rank).toFixed(2)}</td></tr>`).join("")
      : result?.qualified
        ? result.qualified.map((id, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(records("couples").find(couple => couple.id === id)?.coupleNumber || id)}</td><td>${result.counts?.[id] ?? ""}</td></tr>`).join("")
        : "";
  const unresolvedData = result?.unresolvedTies?.length ? result.unresolvedTies : result?.unresolvedTie?.length ? [result.unresolvedTie] : [];
  let resolutionForm = "";
  const selectedCompetition = records("competitions").find(item => item.id === selected?.competitionId);
  if (canManageEvents(state.role) && selectedCompetition?.scoringMode === "skating" && result?.status !== "complete" && selected?.type === "elimination" && result?.unresolvedTie?.length) {
    const cutoff = Math.min(...result.unresolvedTie.map(id => result.counts[id]));
    const higherCount = Object.values(result.counts).filter(count => count > cutoff).length;
    const slots = Number(selected.recallsRequired) - higherCount;
    resolutionForm = `<form id="adjudicationForm" class="card"><h3>Chairman recall decision</h3><p>Select exactly ${slots} couple(s) to advance.</p>${result.unresolvedTie.map(id => `<label><input type="checkbox" name="cutoff" value="${idLabel(id)}"> #${escapeHtml(records("couples").find(couple => couple.id === id)?.coupleNumber || id)}</label>`).join("")}<button class="primary" type="submit">Apply decision and recalculate</button></form>`;
  } else if (canManageEvents(state.role) && selectedCompetition?.scoringMode === "skating" && result?.status !== "complete" && unresolvedData.length) {
    resolutionForm = `<form id="adjudicationForm" class="card"><h3>Chairman tie decisions</h3><p>Choose the approved winner for each unresolved Skating tie.</p>${unresolvedData.map((tie, index) => {
      const candidates = tie.coupleIds || tie;
      const label = `${tie.danceId ? `${tie.danceId} · ` : ""}Place ${tie.place || index + 1}`;
      const key = tie.danceId ? `${tie.danceId}|${tie.place}` : `overall|${tie.place || index + 1}`;
      return `<label>${escapeHtml(label)}<select name="${escapeHtml(key)}" required><option value="">Choose couple</option>${candidates.map(id => `<option value="${idLabel(id)}">${escapeHtml(records("couples").find(couple => couple.id === id)?.coupleNumber || id)}</option>`).join("")}</select></label>`;
    }).join("")}<button class="primary" type="submit">Apply decisions and recalculate</button></form>`;
  }
  const unresolved = unresolvedData.length || (result && result.status !== "complete")
    ? `<div class="notice warn">These results are not publishable yet. Resolve outstanding ties or scoring decisions, then recalculate.<pre>${escapeHtml(JSON.stringify(unresolvedData, null, 2))}</pre></div>${resolutionForm}`
    : "";
  setPage("results", `<div class="heading"><div><small>COMPETITION RESULTS</small><h1>Results & Rankings</h1><p>Calculate from immutable submissions; publish only complete results.</p></div></div><div class="toolbar"><select id="resultRound">${options}</select><button class="primary" data-action="calculate-results" ${selected ? "" : "disabled"}>Calculate results</button><button class="outline" data-action="publish-results" ${result?.status === "complete" ? "" : "disabled"}>Publish results</button></div>${unresolved}<article class="card tablecard">${table(["PLACE", "COUPLE", "TOTAL"], rows, "Choose a round and calculate its results.")}</article>`);
}

function renderViewer() {
  const rows = records("publicResults").flatMap(result => (result.couples || []).map(couple => `<tr><td>${escapeHtml(result.competitionName)}</td><td>${escapeHtml(result.categoryName)}</td><td>${escapeHtml(result.roundName)}</td><td>${couple.rank}</td><td>${escapeHtml(couple.coupleNumber)}</td><td>${escapeHtml(couple.leader)} / ${escapeHtml(couple.follower)}</td></tr>`)).join("");
  setPage("viewer", `<div class="viewerhero"><div><small>PUBLIC RESULTS PORTAL</small><h1>Published Results</h1><p>Only administrator-published results appear here.</p></div><span class="pill green">Live</span></div><article class="card tablecard">${table(["COMPETITION", "CATEGORY", "ROUND", "PLACE", "COUPLE", "LEADER / FOLLOWER"], rows, "No results have been published.")}</article>`);
}

function renderAll() {
  if (!state.role) return;
  setNavigationAccess();
  renderDashboard();
  renderCompetitions();
  renderCategories();
  renderCouples();
  renderAssignments();
  renderUsers();
  renderPassport();
  renderVerification();
  renderJudge();
  renderSync();
  renderResults();
  renderViewer();
}

function go(id) {
  if (!names[id]) return;
  if (!canAccessPage(state.role, id)) {
    notify("Your role cannot access that page.", true);
    return;
  }
  document.querySelectorAll(".page").forEach(page => page.classList.toggle("show", page.id === id));
  document.querySelectorAll("#nav [data-page]").forEach(button => button.classList.toggle("active", button.dataset.page === id));
  document.getElementById("crumb").textContent = names[id];
  document.getElementById("sidebar").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function selectOptions(items, labelFn, selected) {
  return items.map(item => `<option value="${idLabel(item.id)}" ${item.id === selected ? "selected" : ""}>${escapeHtml(labelFn(item))}</option>`).join("");
}

const schemas = {
  competition: {
    collection: "competitions", title: "Competition",
    fields: [
      ["name", "Competition name", "text"], ["venue", "Venue / city", "text"],
      ["startDate", "Start date", "date"], ["endDate", "End date", "date"],
      ["status", "Status", "select", ["draft", "scheduled", "ongoing", "completed"]],
      ["scoringMode", "Scoring system", "select", ["skating", "ajs", "breaking"]],
      ["competitionClass", "Competition class", "select", ["worldOpen", "championship"]],
      ["ajsTolerance", "AJS outlier tolerance", "number"]
    ]
  },
  category: {
    collection: "categories", title: "Category",
    fields: [
      ["competitionId", "Competition", "competitions"], ["name", "Category name", "text"],
      ["style", "Dance style", "select", ["Latin", "Standard", "Breaking"]],
      ["ageGroup", "Age group", "text"], ["grade", "Grade", "text"], ["dances", "Dances (comma separated)", "text"]
    ]
  },
  couple: {
    collection: "couples", title: "Couple",
    fields: [
      ["competitionId", "Competition", "competitions"], ["categoryId", "Category", "categories"],
      ["coupleNumber", "Couple number", "text"], ["leader", "Leader", "text"],
      ["follower", "Follower", "text"], ["club", "Club", "text"],
      ["status", "Registration status", "select", ["pending", "approved", "withdrawn"]]
    ]
  },
  round: {
    collection: "rounds", title: "Round",
    fields: [
      ["competitionId", "Competition", "competitions"], ["categoryId", "Category", "categories"],
      ["name", "Round name", "text"], ["type", "Round type", "select", ["elimination", "quarterfinal", "semifinal", "final", "breaking", "breaking-tiebreak"]],
      ["order", "Round order", "number"], ["dances", "Dances (comma separated)", "text"],
      ["recallsRequired", "Recall quota per judge", "number"], ["advancementLimit", "Advancement limit", "number"],
      ["parentRoundId", "Parent round (Breaking tie-break)", "rounds"]
    ]
  },
  assignment: {
    collection: "assignments", title: "Judge assignment",
    fields: [
      ["competitionId", "Competition", "competitions"], ["categoryId", "Category", "categories"],
      ["roundId", "Round", "rounds"], ["judgeUid", "Judge account", "judges"],
      ["panel", "Panel", "text"]
    ]
  },
  user: {
    collection: "users", title: "User role",
    fields: [["role", "Role", "select", ["pending", "coach", "adjudicator", "tournamentManager", "admin"]]]
  }
};

function fieldOptions(field, selected) {
  const [key, , type, values] = field;
  if (type === "competitions") {
    const competitions = state.role === "coach"
      ? records("competitions").filter(item => item.status !== "completed")
      : records("competitions");
    return selectOptions(competitions, item => item.name, selected);
  }
  if (type === "categories") return selectOptions(records("categories"), item => `${item.name} (${item.style})`, selected);
  if (type === "rounds") return selectOptions(records("rounds"), item => item.name, selected);
  if (type === "judges") return selectOptions(records("users").filter(user => isAdjudicator(user.role)), item => `${item.displayName || item.email} — ${item.email}`, selected);
  return values.map(value => `<option value="${idLabel(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(key === "role" ? roleLabel(value) : value)}</option>`).join("");
}

function openModal(type, id = "") {
  const schema = schemas[type];
  const isCoachCouple = type === "couple" && state.role === "coach";
  if (!schema || (!canManageEvents(state.role) && !isCoachCouple) || (type === "user" && state.role !== "admin")) return;
  const old = id ? records(schema.collection).find(item => item.id === id) : null;
  if (isCoachCouple && old && (old.coachUid !== state.user.uid || old.status !== "pending")) {
    notify("You can only edit your own pending couple registration.", true);
    return;
  }
  const fields = isCoachCouple
    ? schema.fields.filter(([key]) => key !== "status")
    : schema.fields;
  state.editing = { type, id };
  document.getElementById("modalTitle").textContent = `${old ? "Edit" : "Create"} ${schema.title}`;
  modalBody.innerHTML = `<form id="entityForm" class="fields">${fields.map(field => {
    const [key, label, type, values] = field;
    const value = old?.[key] ?? (key === "ajsTolerance" ? AJS_TOLERANCE_DEFAULTS.worldOpen : "");
    if (type === "select" || ["competitions", "categories", "rounds", "judges"].includes(type)) {
      const required = key !== "parentRoundId";
      return `<label>${escapeHtml(label)}<select name="${key}" ${required ? "required" : ""}><option value="">Choose</option>${fieldOptions(field, value)}</select></label>`;
    }
    return `<label>${escapeHtml(label)}<input name="${key}" type="${type === "number" ? "number" : type}" ${type === "number" ? 'min="0" step="0.1"' : ""} value="${escapeHtml(Array.isArray(value) ? value.join(", ") : value)}" ${type !== "number" || ["recallsRequired", "advancementLimit", "order"].includes(key) ? "required" : ""}></label>`;
  }).join("")}</form><p class="modalnote">${isCoachCouple ? "Your registration is submitted as pending for tournament manager approval." : "Data is stored in Firebase. New accounts remain pending until an administrator assigns a role."}</p>`;
  modal.classList.add("open");
}

function closeModal() {
  modal.classList.remove("open");
  state.editing = null;
}

function assignedUids(categoryId, competitionId) {
  return [...new Set(records("assignments")
    .filter(item => item.status === "active" && (!categoryId || item.categoryId === categoryId) && (!competitionId || item.competitionId === competitionId))
    .map(item => item.judgeUid))];
}

async function saveAssignment(data, oldId) {
  if (oldId) throw new Error("Existing assignments cannot be edited; create a replacement assignment.");
  const judge = records("users").find(user => user.id === data.judgeUid);
  if (!judge || !isAdjudicator(judge.role)) throw new Error("Choose a user with the adjudicator role.");
  const competition = records("competitions").find(item => item.id === data.competitionId);
  const category = records("categories").find(item => item.id === data.categoryId && item.competitionId === data.competitionId);
  const round = records("rounds").find(item => item.id === data.roundId && item.categoryId === data.categoryId && item.competitionId === data.competitionId);
  if (!competition || !category || !round) throw new Error("The competition, category, and round must belong to the same event.");
  if (records("assignments").some(item => item.status === "active" && item.judgeUid === data.judgeUid && item.roundId === data.roundId)) {
    throw new Error("This judge already has an active assignment for that round.");
  }
  const couples = records("couples").filter(item => item.categoryId === data.categoryId);
  const refs = [
    doc(db, "competitions", data.competitionId),
    doc(db, "categories", data.categoryId),
    doc(db, "rounds", data.roundId),
    ...couples.map(item => doc(db, "couples", item.id))
  ];
  if (refs.length > 490) throw new Error("This assignment has too many linked records for one safe atomic update.");
  const assignmentRef = doc(collection(db, "assignments"));
  const batch = writeBatch(db);
  batch.set(assignmentRef, {
    ...data,
    judgeName: displayName(judge),
    status: "active",
    assignedJudgeUids: [data.judgeUid],
    createdBy: state.user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  refs.forEach(ref => batch.update(ref, { assignedJudgeUids: arrayUnion(data.judgeUid), updatedAt: serverTimestamp() }));
  await batch.commit();
}

async function revokeAssignment(assignmentId) {
  const assignment = records("assignments").find(item => item.id === assignmentId);
  if (!assignment || assignment.status !== "active") throw new Error("This assignment is already inactive.");
  if (!window.confirm("Revoke this judge assignment? The judge will lose access to its event data.")) return;
  const remaining = records("assignments").filter(item => item.id !== assignmentId && item.status === "active");
  const judgeUids = filter => [...new Set(remaining.filter(filter).map(item => item.judgeUid))];
  const couples = records("couples").filter(item => item.categoryId === assignment.categoryId && item.competitionId === assignment.competitionId);
  if (couples.length + 4 > 500) throw new Error("This assignment has too many linked records for one safe atomic update.");
  const batch = writeBatch(db);
  batch.update(doc(db, "assignments", assignmentId), { status: "revoked", updatedAt: serverTimestamp() });
  batch.update(doc(db, "competitions", assignment.competitionId), {
    assignedJudgeUids: judgeUids(item => item.competitionId === assignment.competitionId),
    updatedAt: serverTimestamp()
  });
  batch.update(doc(db, "categories", assignment.categoryId), {
    assignedJudgeUids: judgeUids(item => item.categoryId === assignment.categoryId),
    updatedAt: serverTimestamp()
  });
  batch.update(doc(db, "rounds", assignment.roundId), {
    assignedJudgeUids: judgeUids(item => item.roundId === assignment.roundId),
    updatedAt: serverTimestamp()
  });
  for (const couple of couples) {
    batch.update(doc(db, "couples", couple.id), {
      assignedJudgeUids: judgeUids(item => item.categoryId === assignment.categoryId && item.competitionId === assignment.competitionId),
      updatedAt: serverTimestamp()
    });
  }
  await batch.commit();
  notify("Judge assignment revoked.");
}

async function saveEntity() {
  const form = document.getElementById("entityForm");
  if (!form.reportValidity()) return;
  const { type, id } = state.editing;
  const schema = schemas[type];
  if (!canManageEvents(state.role) && !(state.role === "coach" && type === "couple")) {
    throw new Error("Your role cannot save this record.");
  }
  if (type === "user" && state.role !== "admin") throw new Error("Only an administrator can change account roles.");
  const data = {};
  const fields = state.role === "coach" && type === "couple"
    ? schema.fields.filter(([key]) => key !== "status")
    : schema.fields;
  const formData = new FormData(form);
  for (const [key, , typeName] of fields) {
    const value = String(formData.get(key) || "").trim();
    if (typeName === "number") data[key] = value === "" ? null : Number(value);
    else if (key === "dances") data[key] = value.split(",").map(item => item.trim()).filter(Boolean);
    else data[key] = value;
  }

  if (type === "round" && data.type === "breaking-tiebreak" && !data.parentRoundId) {
    throw new Error("A Breaking tie-break round must be linked to its tied parent round.");
  }
  if (type === "assignment") {
    await saveAssignment(data, id);
    closeModal();
    notify("Judge assignment saved.");
    return;
  }
  if (type === "user") {
    if (!["pending", "coach", "adjudicator", "tournamentManager", "admin"].includes(data.role)) {
      throw new Error("Choose a valid system role.");
    }
    await updateDoc(doc(db, "users", id), { role: data.role, updatedAt: serverTimestamp() });
    closeModal();
    notify("User role updated.");
    return;
  }
  if (type === "category") data.assignedJudgeUids = assignedUids(id, data.competitionId);
  if (type === "round") data.assignedJudgeUids = assignedUids(data.categoryId, data.competitionId);
  if (type === "couple" && state.role === "coach") {
    const category = records("categories").find(item => item.id === data.categoryId && item.competitionId === data.competitionId);
    if (!category) throw new Error("Choose a category belonging to the selected competition.");
    data.coachUid = state.user.uid;
    data.status = "pending";
    data.assignedJudgeUids = [];
  } else if (type === "couple") {
    data.assignedJudgeUids = assignedUids(data.categoryId, data.competitionId);
  }
  if (type === "competition") data.assignedJudgeUids = id ? assignedUids("", id) : [];
  const ref = schema.collection;
  if (id && state.role === "coach" && type === "couple") {
    const existing = records("couples").find(item => item.id === id);
    if (!existing || existing.coachUid !== state.user.uid || existing.status !== "pending") {
      throw new Error("You can only edit your own pending registrations.");
    }
    await updateDoc(doc(db, ref, id), {
      coupleNumber: data.coupleNumber,
      leader: data.leader,
      follower: data.follower,
      club: data.club,
      updatedAt: serverTimestamp()
    });
  } else if (id) await updateDoc(doc(db, ref, id), { ...data, updatedAt: serverTimestamp() });
  else await addDoc(collection(db, ref), { ...data, createdBy: state.user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  closeModal();
  notify(`${schema.title} saved.`);
}

async function removeEntity(type, id) {
  if (!canManageEvents(state.role) || type === "user" && state.role !== "admin") {
    throw new Error("Your role cannot delete this record.");
  }
  const schema = schemas[type];
  const dependencies = type === "competition"
    ? ["categories", "couples", "rounds", "assignments", "submissions", "results", "publicResults"].some(name => records(name).some(item => item.competitionId === id))
    : type === "category"
      ? ["couples", "rounds", "assignments", "submissions", "results", "publicResults"].some(name => records(name).some(item => item.categoryId === id))
      : type === "round"
        ? records("rounds").some(item => item.parentRoundId === id) || ["submissions", "assignments", "results", "publicResults"].some(name => records(name).some(item => item.roundId === id))
        : type === "couple"
          ? records("submissions").some(item => item.categoryId === records("couples").find(couple => couple.id === id)?.categoryId)
            || records("publicResults").some(item => item.couples?.some(couple => couple.coupleId === id))
          : true;
  if (dependencies) {
    notify("This record has linked data and cannot be deleted. Archive or update its status instead.", true);
    return;
  }
  if (!window.confirm("Delete this record permanently?")) return;
  await deleteDoc(doc(db, schema.collection, id));
  notify(`${schema.title} deleted.`);
}

function parseJudgeForm(form, assignment) {
  const round = records("rounds").find(item => item.id === assignment.roundId);
  const competition = records("competitions").find(item => item.id === assignment.competitionId);
  const couples = records("couples").filter(item => item.categoryId === assignment.categoryId && item.status === "approved");
  const dances = round?.dances?.length ? round.dances : records("categories").find(item => item.id === assignment.categoryId)?.dances || ["Round"];
  const mode = competition?.scoringMode || "skating";
  const values = new FormData(form);
  const marks = {};
  if (assignment.status !== "active") throw new Error("This assignment is no longer active.");

  if (mode === "skating" && round?.type === "elimination") {
    marks.recalls = values.getAll("recall");
    if (marks.recalls.length !== Number(round.recallsRequired || 0)) throw new Error(`Select exactly ${round.recallsRequired || 0} recalls.`);
  } else if (mode === "skating") {
    marks.dances = {};
    for (const dance of dances) {
      const danceMarks = {};
      for (const couple of couples) danceMarks[couple.id] = Number(values.get(`rank:${dance}:${couple.id}`));
      if (Object.values(danceMarks).some(rank => !Number.isInteger(rank)) || new Set(Object.values(danceMarks)).size !== couples.length) {
        throw new Error(`Every couple needs a unique rank for ${dance}.`);
      }
      marks.dances[dance] = danceMarks;
    }
  } else if (mode === "ajs") {
    marks.dances = {};
    for (const dance of dances) {
      marks.dances[dance] = {};
      for (const couple of couples) {
        marks.dances[dance][couple.id] = {};
        for (const criterion of ["TQ", "MM", "PS", "CP"]) {
          const value = Number(values.get(`score:${dance}:${couple.id}:${criterion}`));
          if (!Number.isFinite(value) || value < 0 || value > 10) throw new Error(`${criterion} must be between 0 and 10.`);
          marks.dances[dance][couple.id][criterion] = value;
        }
      }
    }
    marks.untieVote = String(values.get("untieVote") || "");
  } else {
    if (couples.length !== 2) throw new Error("Breaking battles require exactly two registered participants.");
    marks.ballots = Object.fromEntries(["technique", "vocabulary", "execution", "musicality", "originality"].map(criterion => [criterion, values.get(`vote:${criterion}`)]));
    if (Object.values(marks.ballots).some(value => !value)) throw new Error("Choose a battle participant for every criterion.");
  }
  return { marks, scoringMode: mode };
}

function submitJudgeForm(form) {
  if (!isAdjudicator(state.role)) throw new Error("Only assigned adjudicators can submit marks.");
  const assignment = records("assignments").find(item => item.id === state.selectedAssignmentId);
  if (!assignment) throw new Error("Choose an active judge assignment.");
  const { marks, scoringMode } = parseJudgeForm(form, assignment);
  const submissionId = `${assignment.id}_${state.user.uid}`;
  if (records("submissions").some(item => item.id === submissionId)) {
    throw new Error("A judging sheet has already been submitted for this assignment.");
  }
  const payload = {
    assignmentId: assignment.id,
    competitionId: assignment.competitionId,
    categoryId: assignment.categoryId,
    roundId: assignment.roundId,
    judgeUid: state.user.uid,
    scoringMode,
    marks,
    status: "submitted",
    createdAt: serverTimestamp()
  };
  const promise = setDoc(doc(db, "submissions", submissionId), payload);
  notify(navigator.onLine ? "Submission sent; waiting for server confirmation." : "Submission queued offline and will sync when connection returns.");
  promise.then(() => notify("Submission confirmed by Firebase."))
    .catch(error => {
      console.error("Submission sync failed:", error);
      notify(`Submission sync failed: ${error.message}`, true);
    });
  form.reset();
}

async function hashToken(token) {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function makeQr(coupleId) {
  const couple = records("couples").find(item => item.id === coupleId);
  if (!couple || !canManageEvents(state.role)) throw new Error("Only tournament managers can issue registration QR codes.");
  const token = crypto.randomUUID();
  const tokenHash = await hashToken(token);
  await setDoc(doc(db, "qrTokens", tokenHash), {
    coupleId,
    competitionId: couple.competitionId,
    status: "active",
    createdAt: serverTimestamp(),
    createdBy: state.user.uid
  });
  document.getElementById("modalTitle").textContent = `Check-in QR · Couple #${couple.coupleNumber}`;
  modalBody.innerHTML = '<p>Present this one-time code to the event check-in administrator.</p><canvas id="qrCanvas"></canvas>';
  modal.classList.add("open");
  const canvas = document.getElementById("qrCanvas");
  canvas.hidden = false;
  await QRCode.toCanvas(canvas, `dancescore://checkin/${token}`, { width: 220, margin: 2 });
  notify(`QR issued for couple #${couple.coupleNumber}. Keep the token private.`);
}

async function verifyQr(value) {
  if (!canManageEvents(state.role)) throw new Error("Only tournament managers can verify check-ins.");
  const token = value.trim().replace(/^dancescore:\/\/checkin\//, "");
  if (!token) throw new Error("Enter or scan a QR token.");
  const tokenHash = await hashToken(token);
  const result = document.getElementById("qrResult");
  await runTransaction(db, async transaction => {
    const tokenRef = doc(db, "qrTokens", tokenHash);
    const tokenSnapshot = await transaction.get(tokenRef);
    if (!tokenSnapshot.exists() || tokenSnapshot.data().status !== "active") throw new Error("QR token is invalid or already used.");
    const tokenData = tokenSnapshot.data();
    const coupleRef = doc(db, "couples", tokenData.coupleId);
    const coupleSnapshot = await transaction.get(coupleRef);
    if (!coupleSnapshot.exists() || coupleSnapshot.data().status !== "approved") throw new Error("Couple is not approved for check-in.");
    transaction.update(tokenRef, { status: "used", usedAt: serverTimestamp(), usedBy: state.user.uid });
    transaction.update(coupleRef, { checkedIn: true, checkedInAt: serverTimestamp(), updatedAt: serverTimestamp() });
    const checkinRef = doc(collection(db, "checkins"));
    transaction.set(checkinRef, { coupleId: tokenData.coupleId, competitionId: tokenData.competitionId, createdBy: state.user.uid, createdAt: serverTimestamp() });
    result.textContent = `Verified and checked in couple #${coupleSnapshot.data().coupleNumber}.`;
  });
}

function submissionsForRound(roundId) {
  return records("submissions").filter(item => item.roundId === roundId && item.status === "submitted");
}

function calculateSelectedRound(roundId, resolutions = {}) {
  const round = records("rounds").find(item => item.id === roundId);
  if (!round) throw new Error("Choose a configured round.");
  const competition = records("competitions").find(item => item.id === round.competitionId);
  const couples = records("couples").filter(item => item.categoryId === round.categoryId && item.status === "approved");
  const submissions = submissionsForRound(roundId);
  if (!competition || couples.length === 0 || submissions.length === 0) throw new Error("The selected round needs a competition, registered couples, and judge submissions.");

  let result;
  if (competition.scoringMode === "skating" && round.type === "elimination") {
    result = calculateSkatingElimination({
      coupleIds: couples.map(item => item.id),
      recallsRequired: Number(round.recallsRequired),
      recallsByJudge: Object.fromEntries(submissions.map(item => [item.judgeUid, item.marks.recalls || []])),
      chairmanChoices: { cutoff: resolutions.cutoff || [] }
    });
  } else if (competition.scoringMode === "skating") {
    const dances = (round.dances?.length ? round.dances : records("categories").find(item => item.id === round.categoryId)?.dances || ["Round"])
      .map(danceId => ({
        danceId,
        marksByJudge: Object.fromEntries(submissions.filter(item => item.marks.dances?.[danceId]).map(item => [item.judgeUid, item.marks.dances[danceId]])),
        chairmanChoices: Object.fromEntries(Object.entries(resolutions)
          .filter(([key]) => key.startsWith(`${danceId}|`))
          .map(([key, value]) => [key.split("|")[1], value]))
      }));
    const overallChoices = Object.fromEntries(Object.entries(resolutions)
      .filter(([key]) => key.startsWith("overall|"))
      .map(([key, value]) => [key.split("|")[1], value]));
    result = calculateSkatingSummary({ coupleIds: couples.map(item => item.id), dances, chairmanChoices: overallChoices });
  } else if (competition.scoringMode === "ajs") {
    const dances = (round.dances?.length ? round.dances : records("categories").find(item => item.id === round.categoryId)?.dances || ["Round"]);
    const scoresByDance = Object.fromEntries(dances.map(dance => [dance, Object.fromEntries(couples.map(couple => [
      couple.id,
      Object.fromEntries(["TQ", "MM", "PS", "CP"].map(criterion => [criterion, submissions.flatMap(item => {
        const score = item.marks.dances?.[dance]?.[couple.id]?.[criterion];
        return Number.isFinite(score) ? [score] : [];
      })]))
    ]))]));
    const competitionClass = competition.competitionClass || "worldOpen";
    result = calculateAjsRound({
      coupleIds: couples.map(item => item.id),
      scoresByDance,
      tolerance: Number(competition.ajsTolerance || AJS_TOLERANCE_DEFAULTS[competitionClass]),
      roundType: round.type,
      advancementLimit: round.advancementLimit || null,
      untieVotes: Object.fromEntries(couples.map(couple => [couple.id, submissions.filter(item => item.marks.untieVote === couple.id).length]))
    });
  } else if (round.type === "breaking-tiebreak") {
    const parentRound = records("rounds").find(item => item.id === round.parentRoundId);
    if (!parentRound || parentRound.type !== "breaking" || parentRound.categoryId !== round.categoryId) {
      throw new Error("Choose a valid parent Breaking round in the same category before calculating its tie-break.");
    }
    const parentSubmissions = submissionsForRound(parentRound.id);
    if (!parentSubmissions.length) throw new Error("The parent Breaking round has no judge ballots.");
    const ballotsByJudge = Object.fromEntries(parentSubmissions.map(item => [item.judgeUid, item.marks.ballots]));
    const tieBreakBallotsByJudge = Object.fromEntries(submissions.map(item => [item.judgeUid, item.marks.ballots]));
    const parentResult = calculateBreakingBattle({ coupleIds: couples.map(item => item.id), ballotsByJudge });
    if (!parentResult.tieBreakRequired) throw new Error("A Breaking tie-break is only valid when the parent round is tied.");
    result = calculateBreakingBattle({ coupleIds: couples.map(item => item.id), ballotsByJudge, tieBreakBallotsByJudge });
  } else {
    const ballotsByJudge = Object.fromEntries(submissions.map(item => [item.judgeUid, item.marks.ballots]));
    result = calculateBreakingBattle({ coupleIds: couples.map(item => item.id), ballotsByJudge });
  }
  return { ...result, roundId, competitionId: competition.id, categoryId: round.categoryId, scoringMode: competition.scoringMode, calculatedAt: new Date().toISOString() };
}

async function calculateAndSaveResults(resolutions = {}) {
  if (!canManageEvents(state.role)) throw new Error("Only tournament managers can calculate results.");
  const roundId = document.getElementById("resultRound")?.value || state.selectedRoundId;
  const result = calculateSelectedRound(roundId, resolutions);
  state.calculated = result;
  await setDoc(doc(db, "results", roundId), { ...result, calculatedBy: state.user.uid, updatedAt: serverTimestamp() });
  if (result.status !== "complete") await deleteDoc(doc(db, "publicResults", roundId));
  renderAll();
  go("results");
  notify(result.status === "complete" ? "Results calculated." : "Results calculated with unresolved decisions; publication is blocked.");
}

async function publishResults() {
  if (!canManageEvents(state.role)) throw new Error("Only tournament managers can publish results.");
  const result = state.calculated;
  if (!result || result.status !== "complete") throw new Error("Resolve all ties and calculate complete results before publishing.");
  const round = records("rounds").find(item => item.id === result.roundId);
  const category = records("categories").find(item => item.id === result.categoryId);
  const competition = records("competitions").find(item => item.id === result.competitionId);
  const placements = result.placements
    ? Object.entries(result.placements).map(([id, rank]) => ({ id, rank })).sort((a, b) => a.rank - b.rank)
    : (result.qualified || result.ranking || []).map((id, index) => ({ id, rank: index + 1 }));
  const couples = placements.map(({ id, rank }) => {
    const couple = records("couples").find(item => item.id === id);
    if (!couple) throw new Error(`Cannot publish: couple ${id} is missing.`);
    return { coupleId: id, rank, coupleNumber: couple.coupleNumber, leader: couple.leader, follower: couple.follower, club: couple.club };
  });
  const publication = {
    roundId: result.roundId,
    competitionName: competition?.name || "",
    categoryName: category?.name || "",
    roundName: round?.name || "",
    scoringMode: result.scoringMode,
    couples,
    publishedBy: state.user.uid,
    publishedAt: serverTimestamp()
  };
  await setDoc(doc(db, "publicResults", result.roundId), publication);
  notify("Results published to the public viewer.");
}

async function handleAction(button) {
  const action = button.dataset.action;
  if (action === "toggle-auth") {
    authMode = authMode === "signin" ? "register" : "signin";
    renderAuthGate();
  } else if (action === "public-view") {
    state.role = "guest";
    hideGate();
    setNavigationAccess();
    subscribeData();
    renderAll();
    go("viewer");
  } else if (action === "signout") {
    await signOut(auth);
  } else if (action === "create") {
    openModal(button.dataset.type);
  } else if (action === "edit") {
    openModal(button.dataset.type, button.dataset.id);
  } else if (action === "delete") {
    await removeEntity(button.dataset.type, button.dataset.id);
  } else if (action === "revoke-assignment") {
    await revokeAssignment(button.dataset.id);
  } else if (action === "make-qr") {
    await makeQr(button.dataset.id);
  } else if (action === "start-scan") {
    if (!canManageEvents(state.role)) throw new Error("Tournament manager access is required.");
    state.qrScanner ||= new Html5Qrcode("qrReader");
    await state.qrScanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 240 }, text => {
      state.qrScanner.stop().catch(error => console.error("Unable to stop QR scanner:", error));
      verifyQr(text).catch(error => {
        console.error("QR verification failed:", error);
        document.getElementById("qrResult").textContent = error.message;
      });
    }, () => {});
    notify("Camera started. Scan an active registration QR.");
  } else if (action === "stop-scan" && state.qrScanner?.isScanning) {
    await state.qrScanner.stop();
    notify("Camera stopped.");
  } else if (action === "retry-sync") {
    if (!navigator.onLine) throw new Error("The device is offline; pending writes will sync when it reconnects.");
    await enableNetwork(db);
    notify("Firebase sync connection refreshed.");
  } else if (action === "calculate-results") {
    await calculateAndSaveResults();
  } else if (action === "resolve-results") {
    const form = document.getElementById("adjudicationForm");
    if (!form?.reportValidity()) return;
    const values = new FormData(form);
    const cutoff = values.getAll("cutoff");
    const choices = Object.fromEntries([...values.entries()].filter(([key]) => key !== "cutoff"));
    choices.cutoff = cutoff;
    const selected = records("rounds").find(round => round.id === (document.getElementById("resultRound")?.value || state.selectedRoundId));
    if (selected?.type === "elimination") {
      const result = state.calculated?.roundId === selected.id
        ? state.calculated
        : records("results").find(item => item.roundId === selected.id);
      const threshold = Math.min(...(result?.unresolvedTie || []).map(id => result.counts[id]));
      const slots = Number(selected.recallsRequired) - Object.values(result?.counts || {}).filter(count => count > threshold).length;
      if (cutoff.length !== slots) throw new Error(`Select exactly ${slots} couples for this recall tie.`);
    }
    await calculateAndSaveResults(choices);
  } else if (action === "publish-results") {
    await publishResults();
  }
}

document.addEventListener("click", event => {
  const pageButton = event.target.closest("[data-page]");
  if (pageButton) go(pageButton.dataset.page);
  const goto = event.target.closest("[data-goto]");
  if (goto) go(goto.dataset.goto);
  const actionButton = event.target.closest("[data-action]");
  if (actionButton) handleAction(actionButton).catch(error => {
    console.error(`Action ${actionButton.dataset.action} failed:`, error);
    notify(error.message, true);
  });
});

document.addEventListener("submit", event => {
  if (event.target.id === "authForm") {
    event.preventDefault();
    handleAuthSubmit(event.target);
  } else if (event.target.id === "entityForm") {
    event.preventDefault();
    saveEntity().catch(error => {
      console.error("Save failed:", error);
      notify(`Save failed: ${error.message}`, true);
    });
  } else if (event.target.id === "judgeSubmission") {
    event.preventDefault();
    submitJudgeForm(event.target);
  } else if (event.target.id === "adjudicationForm") {
    event.preventDefault();
    const action = document.createElement("button");
    action.dataset.action = "resolve-results";
    handleAction(action).catch(error => {
      console.error("Result adjudication failed:", error);
      notify(error.message, true);
    });
  } else if (event.target.id === "manualQrForm") {
    event.preventDefault();
    verifyQr(new FormData(event.target).get("token")).catch(error => {
      console.error("QR verification failed:", error);
      document.getElementById("qrResult").textContent = error.message;
    });
  }
});

document.addEventListener("change", event => {
  if (event.target.id === "judgeAssignment") {
    state.selectedAssignmentId = event.target.value;
    renderAll();
    go("judge");
  }
  if (event.target.id === "resultRound") {
    state.selectedRoundId = event.target.value;
    state.calculated = null;
    renderAll();
    go("results");
  }
  if (event.target.id === "passportCouple") {
    const coupleId = event.target.value;
    const history = document.getElementById("passportHistory");
    const couple = records("couples").find(item => item.id === coupleId);
    if (!history || !couple) return;
    const results = records("publicResults").flatMap(result => (result.couples || []).filter(item => item.coupleId === coupleId).map(item => ({ ...item, result })));
    history.innerHTML = `<h2>#${escapeHtml(couple.coupleNumber)} · ${escapeHtml(couple.leader)} / ${escapeHtml(couple.follower)}</h2>${results.map(item => `<div class="lineitem"><b>${escapeHtml(item.result.competitionName)} · ${escapeHtml(item.result.categoryName)}</b><span>${escapeHtml(item.result.roundName)}</span><b>${item.rank}</b></div>`).join("") || "<p>No published results.</p>"}`;
  }
  if (event.target.id === "compFilter") {
    const status = event.target.value.toLowerCase();
    document.querySelectorAll("#compTable tbody tr").forEach(row => {
      row.hidden = status && !row.textContent.toLowerCase().includes(status);
    });
  }
});

document.addEventListener("input", event => {
  if (!["compSearch", "coupleSearch"].includes(event.target.id)) return;
  const tableId = event.target.id === "compSearch" ? "compTable" : "coupleTable";
  const queryText = event.target.value.toLowerCase();
  document.querySelectorAll(`#${tableId} tbody tr`).forEach(row => {
    row.hidden = !row.textContent.toLowerCase().includes(queryText);
  });
});

document.getElementById("menu").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));
document.getElementById("close").addEventListener("click", () => closeModal());
document.getElementById("cancel").addEventListener("click", () => closeModal());
document.getElementById("save").addEventListener("click", () => {
  const form = document.getElementById("entityForm");
  if (form) form.requestSubmit();
});
modal.addEventListener("click", event => { if (event.target === modal) closeModal(); });
window.addEventListener("online", () => {
  document.querySelector(".mode").textContent = "● Connected";
  enableNetwork(db).catch(error => {
    console.error("Unable to reconnect Firestore:", error);
    notify(`Reconnection failed: ${error.message}`, true);
  });
});
window.addEventListener("offline", () => { document.querySelector(".mode").textContent = "● Offline"; });

onAuthStateChanged(auth, async user => {
  if (user && !authFlowInProgress && state.loadedUid === user.uid) return;
  stopSubscriptions();
  state.user = user;
  state.profile = null;
  state.role = null;
  state.loadedUid = "";
  if (!user) {
    renderAuthGate();
    return;
  }
  if (authFlowInProgress) return;
  await activateUser(user);
});
