// End-to-end API smoke test. Run the dev server first (`npm run dev:local`), then:
//   node dev/api-smoke.mjs [baseUrl]
const base = process.argv[2] || 'http://localhost:3000';
let failures = 0;

function check(name, cond, extra = '') {
  if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`);
}

async function call(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const id = 'smoke-' + Date.now().toString(36);
const adminPhone = '9000000001';
const memberPhone = '9000000002';
const outsiderPhone = '9000000003';
const trip = () => ({
  tripName: 'Smoke', adminPhone, baseCurrency: 'INR', expenses: [], poolDeposits: [], settlements: [],
  travelers: [
    { id: 't1', name: 'Admin', phone: adminPhone },
    { id: 't2', name: 'Member', phone: memberPhone }
  ]
});

let r = await call('/api/health');
check('health ok', r.status === 200 && r.json.ok, JSON.stringify(r));

r = await call(`/api/trips/${id}`);
check('unknown trip -> 404', r.status === 404);

r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: trip() } });
check('create without actor phone -> 403', r.status === 403);

r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: { ...trip(), travelers: [] } }, headers: { 'x-actor-phone': adminPhone } });
check('invalid payload (no travelers) -> 400', r.status === 400, JSON.stringify(r));

r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: trip() }, headers: { 'x-actor-phone': adminPhone } });
check('admin creates trip', r.status === 200 && r.json.ok, JSON.stringify(r));

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'status', phone: outsiderPhone } });
check('status for uninvited phone -> 403', r.status === 403);

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'status', phone: adminPhone } });
check('status: admin needs PIN setup', r.status === 200 && r.json.requiresPin === true, JSON.stringify(r));

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'setup', phone: adminPhone, pin: '12ab56' } });
check('weak PIN rejected', r.status === 400);

// guessable PINs are refused when a PIN is created
for (const weak of ['123456', '111111', '121212', '123123', '112233', '111222', '654321', '890123', '000000', '123321', '000001']) {
  r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'setup', phone: adminPhone, pin: weak } });
  check(`guessable PIN ${weak} is refused`, r.status === 400 && r.json.code === 'weak_pin', JSON.stringify(r));
}

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'setup', phone: adminPhone, pin: '482913' } });
check('admin PIN setup returns session', r.status === 200 && r.json.sessionToken, JSON.stringify(r));
const adminToken = r.json.sessionToken;

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'setup', phone: adminPhone, pin: '519374' } });
check('second setup for same phone -> 409', r.status === 409);

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'login', phone: adminPhone, pin: '000000' } });
check('wrong PIN -> 401', r.status === 401);
check('a wrong PIN says how many tries are left', r.json.code === 'bad_pin' && r.json.attemptsLeft === 4 && r.json.error === 'Incorrect PIN.', JSON.stringify(r));
r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'login', phone: adminPhone, pin: '000000' } });
check('the count goes down with each miss', r.json.attemptsLeft === 3, JSON.stringify(r));

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'login', phone: adminPhone, pin: '482913' } });
check('correct PIN login', r.status === 200 && r.json.sessionToken);

r = await call(`/api/trips/${id}`);
check('GET without session -> 401', r.status === 401);

r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': adminToken } });
check('GET with session', r.status === 200 && r.json.data.tripName === 'Smoke', JSON.stringify(r).slice(0, 200));

const updated = trip();
updated.expenses = [{ id: 'e1', amount: 10 }];
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: updated }, headers: { 'x-actor-session': adminToken } });
check('admin updates trip', r.status === 200);

const hijack = trip();
hijack.adminPhone = memberPhone;
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: hijack }, headers: { 'x-actor-session': adminToken } });
check('admin identity change rejected', r.status === 403);

const noAdmin = trip();
noAdmin.travelers = noAdmin.travelers.filter(t => t.phone !== adminPhone);
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: noAdmin }, headers: { 'x-actor-session': adminToken } });
check('removing admin from roster rejected', r.status === 403);

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'setup', phone: memberPhone, pin: '705318' } });
const memberToken = r.json.sessionToken;
check('member PIN setup', r.status === 200 && memberToken);

r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: updated }, headers: { 'x-actor-session': memberToken } });
check('member cannot write', r.status === 403);

r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': memberToken } });
check('member can read', r.status === 200);

// ---- member expense requests ----
const reqExpense = () => ({
  date: '2026-12-17', category: 'Food & Dining', description: 'Chai for all', amount: 120, currency: 'INR', fxRate: 1, baseAmount: 120,
  payers: [{ travelerId: 't2', amount: 120 }], splitMode: 'equal',
  splits: [{ travelerId: 't1', amount: 60 }, { travelerId: 't2', amount: 60 }]
});
const reqUrl = `/api/trips/${id}/requests`;
r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: reqExpense() } });
check('request without session -> 401', r.status === 401);
r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: { ...reqExpense(), amount: -5 } }, headers: { 'x-actor-session': memberToken } });
check('request with negative amount -> 400', r.status === 400, JSON.stringify(r));
r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: { ...reqExpense(), description: '  ' } }, headers: { 'x-actor-session': memberToken } });
check('request without description -> 400', r.status === 400);
r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: { ...reqExpense(), paidByPool: true, place: '  Baga Beach  ' } }, headers: { 'x-actor-session': memberToken } });
check('member submits request (pool flag ignored)', r.status === 200 && r.json.id, JSON.stringify(r));
const reqId = r.json.id;
r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: reqExpense() }, headers: { 'x-actor-session': adminToken } });
check('admin cannot submit a request', r.status === 400);

r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': memberToken } });
check('member sees own pending request', r.status === 200 && r.json.requests.length === 1 && r.json.requests[0].status === 'pending' && r.json.requests[0].name === 'Member' && r.json.requests[0].expense.paidByPool === false && r.json.requests[0].expense.place === 'Baga Beach', JSON.stringify(r.json.requests));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': adminToken } });
check('admin sees the request', r.status === 200 && r.json.requests.length === 1 && r.json.requests[0].id === reqId);

r = await call(reqUrl, { method: 'POST', body: { action: 'decide', id: reqId, decision: 'approve' }, headers: { 'x-actor-session': memberToken } });
check('member cannot decide', r.status === 403);
r = await call(reqUrl, { method: 'POST', body: { action: 'decide', id: reqId, decision: 'approve', expenseId: 'e_1' }, headers: { 'x-actor-session': adminToken } });
check('admin approves', r.status === 200 && r.json.status === 'approved', JSON.stringify(r));
r = await call(reqUrl, { method: 'POST', body: { action: 'decide', id: reqId, decision: 'approve', expenseId: 'e_1' }, headers: { 'x-actor-session': adminToken } });
check('approving twice is idempotent', r.status === 200);
r = await call(reqUrl, { method: 'POST', body: { action: 'decide', id: reqId, decision: 'reject' }, headers: { 'x-actor-session': adminToken } });
check('cannot reject an approved request -> 409', r.status === 409);
r = await call(reqUrl, { method: 'POST', body: { action: 'withdraw', id: reqId }, headers: { 'x-actor-session': memberToken } });
check('cannot withdraw a decided request -> 404', r.status === 404);

r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: reqExpense() }, headers: { 'x-actor-session': memberToken } });
const reqId2 = r.json.id;
r = await call(reqUrl, { method: 'POST', body: { action: 'withdraw', id: reqId2 }, headers: { 'x-actor-session': memberToken } });
check('member withdraws own pending request', r.status === 200);
r = await call(reqUrl, { method: 'POST', body: { action: 'submit', expense: reqExpense() }, headers: { 'x-actor-session': memberToken } });
r = await call(reqUrl, { method: 'POST', body: { action: 'decide', id: r.json.id, decision: 'reject', note: 'Not shared' }, headers: { 'x-actor-session': adminToken } });
check('admin rejects with a note', r.status === 200 && r.json.status === 'rejected');
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': memberToken } });
check('member sees decisions and note', r.json.requests.some(x => x.status === 'approved') && r.json.requests.some(x => x.status === 'rejected' && x.note === 'Not shared'), JSON.stringify(r.json.requests.map(x => x.status)));

// ---- self-service PIN change ----
const authUrl = `/api/trips/${id}/auth`;
const changePin = (body, token) => call(authUrl, { method: 'POST', body: { action: 'change_pin', ...body }, headers: token ? { 'x-actor-session': token } : {} });
r = await changePin({ currentPin: '705318', newPin: '260847' });
check('change PIN without session -> 401', r.status === 401);
r = await changePin({ currentPin: '705318', newPin: '111111' }, memberToken);
check('changing to a guessable PIN -> 400', r.status === 400 && r.json.code === 'weak_pin', JSON.stringify(r));
r = await changePin({ currentPin: '705318', newPin: '22' }, memberToken);
check('change PIN to a malformed PIN -> 400', r.status === 400);
r = await changePin({ currentPin: '705318', newPin: '705318' }, memberToken);
check('change PIN to the same PIN -> 400', r.status === 400);
r = await changePin({ currentPin: '000000', newPin: '260847' }, memberToken);
check('change PIN with wrong current PIN -> 401', r.status === 401 && r.json.error === 'Incorrect PIN.', JSON.stringify(r));
r = await call(authUrl, { method: 'POST', body: { action: 'login', phone: memberPhone, pin: '705318' } });
const secondDevice = r.json.sessionToken;
check('member has a second device session', r.status === 200 && secondDevice);
r = await changePin({ currentPin: '705318', newPin: '260847' }, memberToken);
check('member changes own PIN', r.status === 200 && r.json.ok, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': memberToken } });
check('current device stays signed in', r.status === 200);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': secondDevice } });
check('other devices are signed out', r.status === 401);
r = await call(authUrl, { method: 'POST', body: { action: 'login', phone: memberPhone, pin: '705318' } });
check('old PIN no longer works', r.status === 401);
r = await call(authUrl, { method: 'POST', body: { action: 'login', phone: memberPhone, pin: '260847' } });
check('new PIN works', r.status === 200 && r.json.sessionToken);
let lastChange;
for (let i = 0; i < 5; i++) lastChange = await changePin({ currentPin: '999999', newPin: '913562' }, memberToken);
check('guessing via change PIN locks the account (429)', lastChange.status === 429, JSON.stringify(lastChange));
r = await changePin({ currentPin: '260847', newPin: '913562' }, memberToken);
check('correct current PIN still blocked while locked', r.status === 429);

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'reset_pin', phone: memberPhone }, headers: { 'x-actor-session': memberToken } });
check('member cannot reset PINs', r.status === 403);

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'reset_pin', phone: memberPhone }, headers: { 'x-actor-session': adminToken } });
check('admin resets member PIN', r.status === 200);

r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': memberToken } });
check('reset revokes member session', r.status === 401);

r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'logout' }, headers: { 'x-actor-session': adminToken } });
check('logout ok', r.status === 200);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': adminToken } });
check('logout revokes session', r.status === 401);

// ---- invite link and self-onboarding ----
r = await call(authUrl, { method: 'POST', body: { action: 'login', phone: adminPhone, pin: '482913' } });
const admin2 = r.json.sessionToken;
check('admin signs in again for invite tests', r.status === 200 && admin2, JSON.stringify(r));
const inviteCall = (action, token) => call(authUrl, { method: 'POST', body: { action }, headers: token ? { 'x-actor-session': token } : {} });
r = await inviteCall('invite');
check('invite without session -> 401', r.status === 401);
r = await call(authUrl, { method: 'POST', body: { action: 'login', phone: memberPhone, pin: '913562' } });
r = await call(authUrl, { method: 'POST', body: { action: 'setup', phone: memberPhone, pin: '684027' } });
const member2 = r.json.sessionToken;
r = await inviteCall('invite', member2);
check('member cannot create an invite link -> 403', r.status === 403, JSON.stringify(r));
r = await inviteCall('invite', admin2);
const inviteToken = r.json.token;
check('admin creates an invite link', r.status === 200 && inviteToken && inviteToken.length >= 20, JSON.stringify(r));
r = await inviteCall('invite', admin2);
check('asking again returns the same active link', r.json.token === inviteToken);

const join = (body) => call(authUrl, { method: 'POST', body: { action: 'join', token: inviteToken, ...body } });
r = await call(authUrl, { method: 'POST', body: { action: 'join_info', token: 'not-a-real-token-123456' } });
check('join_info with a bad token -> 403', r.status === 403);
r = await call(authUrl, { method: 'POST', body: { action: 'join_info', token: inviteToken } });
check('join_info shows the trip name for a valid link', r.status === 200 && r.json.tripName === 'Smoke' && r.json.adminName === 'Admin', JSON.stringify(r));
r = await call(authUrl, { method: 'POST', body: { action: 'join', token: 'not-a-real-token-123456', name: 'X', phone: '9000000099', pin: '371965' } });
check('join with a bad token -> 403', r.status === 403);
r = await join({ name: '  ', phone: '9000000099', pin: '371965' });
check('join without a name -> 400', r.status === 400);
r = await join({ name: 'Joiner', phone: '12', pin: '371965' });
check('join with a short number -> 400', r.status === 400);
r = await join({ name: 'Joiner', phone: '9000000099', pin: '121212' });
check('join with a guessable PIN -> 400', r.status === 400 && r.json.code === 'weak_pin', JSON.stringify(r));
r = await join({ name: 'Joiner', phone: '9000000099', pin: '000099' });
check('join with part of your own number as PIN -> 400', r.status === 400 && r.json.code === 'weak_pin', JSON.stringify(r));
r = await join({ name: 'Joiner', phone: '9000000099', pin: '44' });
check('join with a weak PIN -> 400', r.status === 400);

r = await join({ name: 'Joiner', phone: '9000000099', pin: '371965' });
const joinerToken = r.json.sessionToken;
check('stranger joins through the link and gets a session', r.status === 200 && joinerToken && r.json.joined === true, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': joinerToken } });
const joinedRow = r.status === 200 && r.json.data.travelers.find(t => t.phone === '9000000099');
check('joiner is on the roster, flagged as self-joined', Boolean(joinedRow && joinedRow.name === 'Joiner' && joinedRow.selfJoined), JSON.stringify(r.json.data && r.json.data.travelers));
check('joining is written to the activity log', r.json.data.activityLog[0].action === 'Joined by link');
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: { ...trip(), expenses: [{ id: 'x' }] } }, headers: { 'x-actor-session': joinerToken } });
check('a link joiner is view-only (cannot write) -> 403', r.status === 403);
r = await join({ name: 'Joiner Again', phone: '9000000099', pin: '859204' });
check('the same number cannot join twice -> 409', r.status === 409 && r.json.code === 'exists', JSON.stringify(r));
r = await call(authUrl, { method: 'POST', body: { action: 'login', phone: '9000000099', pin: '371965' } });
check('the joiner can sign in later with their PIN', r.status === 200);

// a stale admin save (made before the joiner existed) must not erase them
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const freshUpdatedAt = r.json.updatedAt;
const staleDoc = trip();
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: staleDoc }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': '2000-01-01T00:00:00Z' } });
check('stale admin save is accepted', r.status === 200);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('stale admin save does not erase the joiner', r.json.data.travelers.some(t => t.phone === '9000000099'), JSON.stringify(r.json.data.travelers.map(t => t.name)));
// removing them on purpose (save based on data that already contained them) is honoured
const knownDoc = r.json.data;
knownDoc.travelers = knownDoc.travelers.filter(t => t.phone !== '9000000099');
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: knownDoc }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': new Date(Date.now() + 60000).toISOString() } });
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('an intentional removal still works', !r.json.data.travelers.some(t => t.phone === '9000000099'));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': joinerToken } });
check('a removed traveler loses access -> 403', r.status === 403);

// resetting the link kills the old one
r = await inviteCall('revoke_invite', admin2);
check('admin resets the invite link', r.status === 200 && r.json.token && r.json.token !== inviteToken);
r = await join({ name: 'Late', phone: '9000000055', pin: '420196' });
check('the old link no longer works -> 403', r.status === 403);

// ---- travel lead: adds expenses without approval ----
const expUrl = `/api/trips/${id}/expenses`;
const expCall = (body, token) => call(expUrl, { method: 'POST', body, headers: token ? { 'x-actor-session': token } : {} });
const goodExpense = (over = {}) => ({
  date: '2026-05-01', category: 'Food & Dining', description: 'Lunch', amount: 600, currency: 'INR', fxRate: 1, baseAmount: 600,
  payers: [{ travelerId: 't2', amount: 600 }], splitMode: 'equal',
  splits: [{ travelerId: 't1', amount: 300 }, { travelerId: 't2', amount: 300 }], ...over
});
r = await expCall({ action: 'add_expense', expense: goodExpense() });
check('lead endpoint without a session -> 401', r.status === 401);
r = await expCall({ action: 'add_expense', expense: goodExpense() }, member2);
check('a regular member cannot add directly -> 403', r.status === 403, JSON.stringify(r));

// admin grants the lead flag (fresh base so the save is a normal one)
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const leadDoc = r.json.data;
leadDoc.travelers = leadDoc.travelers.map(t => t.phone === memberPhone ? { ...t, canAddExpenses: true } : t);
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: leadDoc }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': r.json.updatedAt } });
check('admin marks the member as travel lead', r.status === 200, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': member2 } });
check('the lead flag is stored on the traveler', r.json.data.travelers.find(t => t.phone === memberPhone).canAddExpenses === true);

r = await expCall({ action: 'add_expense', expense: goodExpense() }, member2);
const leadExpenseId = r.json.id;
check('lead adds an expense directly', r.status === 200 && leadExpenseId, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const added = r.json.data.expenses.find(e => e.id === leadExpenseId);
check('the expense is in the ledger, attributed to the lead', Boolean(added && added.addedBy === 'Member' && added.addedByPhone === memberPhone && added.baseAmount === 600), JSON.stringify(added));
check('adding is written to the activity log', r.json.data.activityLog[0].action === 'Added Expense' && r.json.data.activityLog[0].actor === 'Member');

r = await expCall({ action: 'add_expense', expense: goodExpense({ payers: [{ travelerId: 't2', amount: 500 }] }) }, member2);
check('payers that do not add up -> 400', r.status === 400, JSON.stringify(r));
r = await expCall({ action: 'add_expense', expense: goodExpense({ splits: [{ travelerId: 't1', amount: 100 }, { travelerId: 't2', amount: 100 }] }) }, member2);
check('a split that does not add up -> 400', r.status === 400);
r = await expCall({ action: 'add_expense', expense: goodExpense({ payers: [{ travelerId: 'ghost', amount: 600 }] }) }, member2);
check('a payer who is not on the trip -> 400', r.status === 400);
r = await expCall({ action: 'add_expense', expense: goodExpense({ date: 'yesterday' }) }, member2);
check('a bad date -> 400', r.status === 400);
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: '  ' }) }, member2);
check('a blank description -> 400', r.status === 400);
r = await expCall({ action: 'add_expense', expense: goodExpense({ amount: -5, baseAmount: -5 }) }, member2);
check('a negative amount -> 400', r.status === 400);
r = await expCall({ action: 'add_expense', expense: goodExpense({ payers: [], paidByPool: true }) }, member2);
check('a pool-paid expense is allowed', r.status === 200, JSON.stringify(r));
r = await expCall({ action: 'add_expense', expense: { ...goodExpense(), addedByPhone: adminPhone, id: 'forged' } }, member2);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('a lead cannot forge who added an expense', !r.json.data.expenses.some(e => e.id === 'forged') && r.json.data.expenses.filter(e => e.addedByPhone === adminPhone).length === 0);

r = await expCall({ action: 'update_expense', id: leadExpenseId, expense: goodExpense({ description: 'Lunch (edited)' }) }, member2);
check('lead edits their own expense', r.status === 200, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const edited = r.json.data.expenses.find(e => e.id === leadExpenseId);
check('the edit keeps the original author', Boolean(edited && edited.description === 'Lunch (edited)' && edited.addedByPhone === memberPhone));

// an expense the admin entered is off limits to the lead
const adminDoc = r.json.data;
adminDoc.expenses = [{ ...goodExpense({ description: 'Hotel' }), id: 'admin-exp', baseAmount: 600 }, ...adminDoc.expenses];
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: adminDoc }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': new Date(Date.now() + 60000).toISOString() } });
r = await expCall({ action: 'update_expense', id: 'admin-exp', expense: goodExpense() }, member2);
check("lead cannot edit the admin's expense -> 403", r.status === 403, JSON.stringify(r));
r = await expCall({ action: 'delete_expense', id: 'admin-exp' }, member2);
check("lead cannot delete the admin's expense -> 403", r.status === 403);
r = await expCall({ action: 'delete_expense', id: leadExpenseId }, member2);
check('lead cannot delete even their own expense -> 403', r.status === 403, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('the expense is still there after the refused delete', r.json.data.expenses.some(e => e.id === leadExpenseId));
r = await expCall({ action: 'delete_expense', id: 'nope' }, admin2);
check('admin deleting a missing expense -> 404', r.status === 404);

// a stale admin save must not erase what the lead added since
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const staleBase = r.json.updatedAt;
const staleDoc2 = r.json.data;
await new Promise(res => setTimeout(res, 30));
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Taxi' }) }, member2);
const taxiId = r.json.id;
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: staleDoc2 }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': staleBase } });
check('stale admin save is accepted (lead case)', r.status === 200);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check("stale admin save keeps the lead's newer expense", r.json.data.expenses.some(e => e.id === taxiId), JSON.stringify(r.json.data.expenses.map(e => e.description)));

r = await expCall({ action: 'delete_expense', id: taxiId }, admin2);
check('admin deletes the lead\'s expense through the endpoint', r.status === 200, JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('the deleted expense is gone and the rest stay', !r.json.data.expenses.some(e => e.id === taxiId) && r.json.data.expenses.some(e => e.id === 'admin-exp') && r.json.data.activityLog[0].action === 'Deleted Expense');

// ---- place tag on expenses ----
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Shack dinner', place: '  Baga Beach  ' }) }, member2);
const placeId = r.json.id;
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('a place is saved, trimmed', r.json.data.expenses.find(e => e.id === placeId).place === 'Baga Beach');
r = await expCall({ action: 'update_expense', id: placeId, expense: goodExpense({ description: 'Shack dinner', place: 'x'.repeat(100) }) }, member2);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('a very long place is cut to 60 characters', r.json.data.expenses.find(e => e.id === placeId).place.length === 60);
r = await expCall({ action: 'update_expense', id: placeId, expense: goodExpense({ description: 'Shack dinner', place: '  ' }) }, member2);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('an empty place is not stored', !('place' in r.json.data.expenses.find(e => e.id === placeId)));
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'No place given' }) }, member2);
const noPlaceId = r.json.id;
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('an expense without a place has none', !('place' in r.json.data.expenses.find(e => e.id === noPlaceId)));
await expCall({ action: 'delete_expense', id: placeId }, admin2);
await expCall({ action: 'delete_expense', id: noPlaceId }, admin2);

// ---- a lead cannot delete, but can ask the admin to ----
const delReqUrl = `/api/trips/${id}/requests`;
const delReqCall = (body, token) => call(delReqUrl, { method: 'POST', body, headers: { 'x-actor-session': token } });
r = await delReqCall({ action: 'request_delete', id: leadExpenseId }, admin2);
check('admin cannot use the delete request (deletes directly) -> 400', r.status === 400);
r = await delReqCall({ action: 'request_delete', id: 'admin-exp' }, member2);
check("lead cannot ask to delete someone else's expense -> 403", r.status === 403, JSON.stringify(r));
r = await delReqCall({ action: 'request_delete', id: 'missing' }, member2);
check('asking to delete a missing expense -> 404', r.status === 404);
r = await delReqCall({ action: 'request_delete', id: leadExpenseId, reason: 'Entered twice' }, member2);
const delReqId = r.json.id;
check('lead asks the admin to delete their expense', r.status === 200 && delReqId, JSON.stringify(r));
r = await delReqCall({ action: 'request_delete', id: leadExpenseId }, member2);
check('asking twice for the same expense -> 409', r.status === 409);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const seen = r.json.requests.find(x => x.id === delReqId);
check('admin sees the delete request with the reason', Boolean(seen && seen.expense.kind === 'delete' && seen.expense.targetId === leadExpenseId && seen.expense.reason === 'Entered twice' && seen.status === 'pending'), JSON.stringify(seen));
check('the expense stays until the admin decides', r.json.data.expenses.some(e => e.id === leadExpenseId));
r = await delReqCall({ action: 'decide', id: delReqId, decision: 'approve' }, member2);
check('a lead cannot approve their own delete request -> 403', r.status === 403);
r = await delReqCall({ action: 'decide', id: delReqId, decision: 'reject', note: 'Keep it for now' }, admin2);
check('admin keeps the expense (rejects the request)', r.status === 200 && r.json.status === 'rejected');
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('a rejected delete request leaves the expense in place', r.json.data.expenses.some(e => e.id === leadExpenseId));
r = await delReqCall({ action: 'request_delete', id: leadExpenseId, reason: 'Really a duplicate' }, member2);
const delReqId2 = r.json.id;
check('after a rejection the lead can ask again', r.status === 200 && delReqId2);
r = await delReqCall({ action: 'decide', id: delReqId2, decision: 'approve' }, admin2);
check('admin approves the delete request', r.status === 200 && r.json.status === 'approved', JSON.stringify(r));
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('approving deletes the expense and logs it', !r.json.data.expenses.some(e => e.id === leadExpenseId) && r.json.data.activityLog[0].action === 'Deleted Expense' && r.json.data.activityLog[0].actor === 'Admin');
check('other expenses are untouched by the delete', r.json.data.expenses.some(e => e.id === 'admin-exp'));
r = await delReqCall({ action: 'decide', id: delReqId2, decision: 'approve' }, admin2);
check('approving again is harmless', r.status === 200);
// withdraw
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
const poolOne = r.json.data.expenses.find(e => e.addedByPhone === memberPhone);
r = await delReqCall({ action: 'request_delete', id: poolOne.id }, member2);
const delReqId3 = r.json.id;
r = await delReqCall({ action: 'withdraw', id: delReqId3 }, member2);
check('lead withdraws a pending delete request', r.status === 200);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } });
check('withdrawing leaves the expense and clears the request', r.json.data.expenses.some(e => e.id === poolOne.id) && !r.json.requests.some(x => x.id === delReqId3));

// revoking the flag takes the power away immediately
const revokeDoc = r.json.data;
revokeDoc.travelers = revokeDoc.travelers.map(t => t.phone === memberPhone ? { ...t, canAddExpenses: false } : t);
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: revokeDoc }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': new Date(Date.now() + 120000).toISOString() } });
r = await expCall({ action: 'add_expense', expense: goodExpense() }, member2);
check('turning the lead flag off blocks adding again -> 403', r.status === 403, JSON.stringify(r));
r = await delReqCall({ action: 'request_delete', id: poolOne.id }, member2);
check('a member who is no longer a lead cannot ask to delete -> 403', r.status === 403, JSON.stringify(r));

// ---- Recently deleted (trash) ----
const getDoc = async () => (await call(`/api/trips/${id}`, { headers: { 'x-actor-session': admin2 } }));
const fresh = async () => { const g = await getDoc(); return { doc: g.json.data, base: g.json.updatedAt }; };
const putAdmin = (doc, base) => call(`/api/trips/${id}`, { method: 'PUT', body: { data: doc }, headers: { 'x-actor-session': admin2, 'x-base-updated-at': base } });
// the lead flag was switched off above; switch it back on for these checks
{
  const { doc, base } = await fresh();
  doc.travelers = doc.travelers.map(t => t.phone === memberPhone ? { ...t, canAddExpenses: true } : t);
  await putAdmin(doc, base);
}
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Trash me' }) }, member2);
const trashId = r.json.id;
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Approve me', receiptData: 'data:image/png;base64,AAAA' }) }, member2);
const approveId = r.json.id;
let beforeTrash = await fresh();
check('trash starts empty or old-only', !(beforeTrash.doc.trash || []).some(t => t.expense.id === trashId));
r = await expCall({ action: 'delete_expense', id: trashId }, admin2);
check('admin delete through the endpoint succeeds', r.status === 200, JSON.stringify(r));
let t1 = await fresh();
const trashed = (t1.doc.trash || []).find(t => t.expense.id === trashId);
check('deleting moves the expense to the trash', Boolean(trashed) && !t1.doc.expenses.some(e => e.id === trashId), JSON.stringify(t1.doc.trash));
check('the trash entry keeps the expense, who deleted it and when', Boolean(trashed && trashed.expense.description === 'Trash me' && trashed.expense.baseAmount === 600 && trashed.deletedBy === 'Admin' && trashed.deletedByPhone === adminPhone && Math.abs(Date.parse(trashed.deletedAt) - Date.now()) < 60000));
check('the delete is still logged', t1.doc.activityLog[0].action === 'Deleted Expense');
r = await expCall({ action: 'delete_expense', id: trashId }, admin2);
check('deleting the same expense twice -> 404 and no duplicate trash entry', r.status === 404 && (await fresh()).doc.trash.filter(t => t.expense.id === trashId).length === 1);

// approving a lead's delete request goes through the trash too
r = await delReqCall({ action: 'request_delete', id: approveId, reason: 'dupe' }, member2);
const trashReq = r.json.id;
r = await delReqCall({ action: 'decide', id: trashReq, decision: 'approve' }, admin2);
check('admin approves another delete request', r.status === 200, JSON.stringify(r));
t1 = await fresh();
const approved = (t1.doc.trash || []).find(t => t.expense.id === approveId);
check('an approved delete request moves the expense to the trash', Boolean(approved) && !t1.doc.expenses.some(e => e.id === approveId) && approved.deletedByPhone === adminPhone);
check('receipt images are not kept in the trash', approved && !('receiptData' in approved.expense) && !JSON.stringify(t1.doc.trash).includes('data:image'));
check('newest deletion comes first', t1.doc.trash[0].expense.id === approveId);

// a plain admin save keeps the trash
{
  const { doc, base } = await fresh();
  r = await putAdmin(doc, base);
  const after = (await fresh()).doc;
  check('a normal admin save keeps the trash', r.status === 200 && after.trash.length === doc.trash.length && after.trash.some(t => t.expense.id === trashId));
}

// a stale admin save (made before a lead delete was approved) must not undo it
r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Stale victim' }) }, member2);
const victimId = r.json.id;
const staleView = await fresh();
check('stale view contains the victim', staleView.doc.expenses.some(e => e.id === victimId));
await new Promise(res => setTimeout(res, 40));
r = await delReqCall({ action: 'request_delete', id: victimId }, member2);
r = await delReqCall({ action: 'decide', id: r.json.id, decision: 'approve' }, admin2);
r = await putAdmin(staleView.doc, staleView.base);
check('stale admin save is accepted (trash case)', r.status === 200, JSON.stringify(r));
t1 = await fresh();
check('stale admin save does not resurrect an approved delete', !t1.doc.expenses.some(e => e.id === victimId), JSON.stringify(t1.doc.expenses.map(e => e.description)));
check('stale admin save keeps the server-side trash entry', t1.doc.trash.some(t => t.expense.id === victimId));
check('stale admin save keeps older trash entries too', t1.doc.trash.some(t => t.expense.id === trashId) && t1.doc.trash.some(t => t.expense.id === approveId));

// restoring (client-side: expense back in the list, entry out of the trash) is not undone by the merge
{
  const { doc, base } = await fresh();
  const entry = doc.trash.find(t => t.expense.id === victimId);
  doc.trash = doc.trash.filter(t => t.expense.id !== victimId);
  doc.expenses = [entry.expense, ...doc.expenses];
  r = await putAdmin(doc, base);
  const after = (await fresh()).doc;
  check('a restore sticks (expense back, trash entry gone)', r.status === 200 && after.expenses.some(e => e.id === victimId) && !after.trash.some(t => t.expense.id === victimId), JSON.stringify(after.trash.map(t => t.expense.id)));
  // the same restore from a stale base can only matter for deletes newer than that base: use a fresh base again
}

// the admin's own app writes trash entries too; they pass through untouched
{
  const { doc, base } = await fresh();
  const mine = { expense: { ...doc.expenses.find(e => e.id === 'admin-exp'), receiptData: 'data:image/png;base64,AAAA' }, deletedAt: new Date().toISOString(), deletedBy: 'Admin' };
  doc.expenses = doc.expenses.filter(e => e.id !== 'admin-exp');
  doc.trash = [mine, ...doc.trash];
  r = await putAdmin(doc, base);
  const after = (await fresh()).doc;
  const kept = after.trash.find(t => t.expense.id === 'admin-exp');
  check('an admin-side delete saved through PUT lands in the trash (receipt dropped)', r.status === 200 && Boolean(kept) && !('receiptData' in kept.expense) && !after.expenses.some(e => e.id === 'admin-exp'));
}

// retention: entries older than 7 days are dropped, junk is ignored, the list is capped at 50
{
  const { doc, base } = await fresh();
  const day = 86400000;
  const mk = (n, ageMs) => ({ expense: { id: 'old-' + n, description: 'Old ' + n, baseAmount: 1, amount: 1 }, deletedAt: new Date(Date.now() - ageMs).toISOString(), deletedBy: 'Admin' });
  doc.trash = [mk('fresh', day), mk('edge', 8 * day), mk('ancient', 30 * day), { expense: null, deletedAt: new Date().toISOString() }, { expense: { description: 'no id' }, deletedAt: new Date().toISOString() }, { expense: { id: 'bad-date' }, deletedAt: 'whenever' }];
  r = await putAdmin(doc, base);
  const after = (await fresh()).doc;
  check('entries older than 7 days and junk entries are dropped on write', r.status === 200 && after.trash.length === 1 && after.trash[0].expense.id === 'old-fresh', JSON.stringify(after.trash.map(t => t.expense.id)));
}
{
  const { doc, base } = await fresh();
  doc.trash = Array.from({ length: 70 }, (_, n) => ({ expense: { id: 'cap-' + n, description: 'Cap ' + n, baseAmount: 1, amount: 1 }, deletedAt: new Date(Date.now() - n * 1000).toISOString(), deletedBy: 'Admin' }));
  r = await putAdmin(doc, base);
  const after = (await fresh()).doc;
  check('trash is capped at 50 on a PUT, newest kept', r.status === 200 && after.trash.length === 50 && after.trash[0].expense.id === 'cap-0' && after.trash[49].expense.id === 'cap-49', after.trash && after.trash.length);
  r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Cap trigger' }) }, member2);
  const capId = r.json.id;
  r = await expCall({ action: 'delete_expense', id: capId }, admin2);
  const capped = (await fresh()).doc;
  check('a server-side delete keeps the cap and puts the new entry first', capped.trash.length === 50 && capped.trash[0].expense.id === capId && !capped.trash.some(t => t.expense.id === 'cap-49'), capped.trash.length);
}
{
  // a server-side delete also prunes entries that expired meanwhile
  const { doc, base } = await fresh();
  doc.trash = [{ expense: { id: 'about-to-expire', description: 'x', baseAmount: 1, amount: 1 }, deletedAt: new Date(Date.now() - 7 * 86400000 + 1500).toISOString(), deletedBy: 'Admin' }];
  await putAdmin(doc, base);
  r = await expCall({ action: 'add_expense', expense: goodExpense({ description: 'Prune trigger' }) }, member2);
  await new Promise(res => setTimeout(res, 2000));
  r = await expCall({ action: 'delete_expense', id: r.json.id }, admin2);
  const pruned = (await fresh()).doc;
  check('a server-side delete drops entries that expired in the meantime', !pruned.trash.some(t => t.expense.id === 'about-to-expire') && pruned.trash.length === 1, JSON.stringify(pruned.trash.map(t => t.expense.id)));
}
r = await call(`/api/trips/${id}`, { method: 'PUT', body: { data: { ...trip(), trash: 'nope' } }, headers: { 'x-actor-session': admin2 } });
check('a trash that is not a list -> 400', r.status === 400);
r = await call(`/api/trips/${id}`, { headers: { 'x-actor-session': member2 } });
check('members do not receive the trash', r.status === 200 && r.json.data.trash === undefined, JSON.stringify(r.json.data.trash));

// lockout after 5 wrong PINs
let last;
for (let i = 0; i < 5; i++) last = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'login', phone: adminPhone, pin: '999999' } });
check('5th wrong PIN locks account (429)', last.status === 429, JSON.stringify(last));
r = await call(`/api/trips/${id}/auth`, { method: 'POST', body: { action: 'login', phone: adminPhone, pin: '482913' } });
check('correct PIN still blocked while locked', r.status === 429);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll API checks passed');
process.exit(failures ? 1 : 0);
